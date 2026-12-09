import { spawn } from "node:child_process";
import { accessSync, chmodSync, constants, existsSync } from "node:fs";
import { dirname } from "node:path";
import type { EngineStatus } from "@shared/models/desktop";
import { getPackagedStageEngineBinaryPath } from "./helpers/stage-engine-binary";
import {
  fetchReadiness,
  findStageEngineManifest,
  getSidecarEnv,
  getSidecarPort,
  killProcessOnPort,
  logSidecarOutput,
  type SidecarChildProcess,
  waitForExit,
  waitForReadiness,
} from "./helpers/sidecar";
import {
  ENGINE_DEFAULT_PORT,
  ENGINE_IDLE_SHUTDOWN_MS,
  ENGINE_SHUTDOWN_TIMEOUT_MS,
} from "./helpers/engine-constants";
import { logDesktopDebug, logDesktopInfo, logDesktopWarn } from "./helpers/desktop-log";
import { delay } from "./helpers/time";

export class SidecarSupervisor {
  private child: SidecarChildProcess | null = null;
  private status: EngineStatus = {
    adopted: false,
    pid: null,
    port: ENGINE_DEFAULT_PORT,
    state: "idle",
  };
  private lastEngineActivityAt = 0;
  private idleShutdownHoldCount = 0;
  private idleShutdownTimer: ReturnType<typeof setTimeout> | null = null;
  private stopPromise: Promise<EngineStatus> | null = null;
  private startPromise: Promise<EngineStatus> | null = null;

  getStatus(): EngineStatus {
    return { ...this.status };
  }

  async getLiveStatus(): Promise<EngineStatus> {
    if (this.status.state !== "ready" && this.status.state !== "starting") {
      return this.getStatus();
    }

    const readiness = await fetchReadiness(this.status.port);
    if (readiness?.ready) {
      return this.getStatus();
    }

    // Keep the child handle (don't null it) so a frozen-but-alive engine can still
    // be reaped by stop() before a restart — otherwise it holds the port and the
    // retry's fresh engine can't bind, and the user is forced to restart Stage.
    this.status = {
      adopted: this.status.adopted,
      error: `Stage Engine is not responding on port ${this.status.port}.`,
      pid: this.status.pid,
      port: this.status.port,
      state: "failed",
    };

    return this.getStatus();
  }

  markEngineActivity() {
    this.lastEngineActivityAt = Date.now();
    this.scheduleIdleShutdown();
  }

  holdIdleShutdown() {
    this.idleShutdownHoldCount += 1;
    this.clearIdleShutdownTimer();
  }

  releaseIdleShutdown() {
    this.idleShutdownHoldCount = Math.max(0, this.idleShutdownHoldCount - 1);
    this.scheduleIdleShutdown();
  }

  async start() {
    if (this.stopPromise) {
      await this.stopPromise;
    }

    if (this.status.state === "ready") {
      const readiness = await fetchReadiness(this.status.port);
      if (!readiness?.ready) {
        logDesktopWarn(
          "stage-engine",
          `cached ready state is stale on port ${this.status.port}; restarting Stage Engine`,
        );
        await this.resetUnresponsiveReadyState();
      } else {
        logDesktopDebug(
          `sidecar start joined existing state=ready port=${this.status.port}`,
        );
        this.markEngineActivity();
        return this.getStatus();
      }
    }

    if (this.startPromise) {
      logDesktopDebug(
        `sidecar start joined in-flight startup port=${this.status.port}`,
      );
      this.markEngineActivity();
      return this.startPromise;
    }

    this.startPromise = this.bootSidecar();
    try {
      return await this.startPromise;
    } finally {
      this.startPromise = null;
    }
  }

  private async bootSidecar(): Promise<EngineStatus> {
    const startedAt = Date.now();
    const port = getSidecarPort();
    this.status = { adopted: false, pid: null, port, state: "starting" };
    logDesktopDebug(`sidecar start requested port=${port}`);

    const existingReadiness = await fetchReadiness(port);

    if (existingReadiness?.ready) {
      logDesktopWarn(
        "stage-engine",
        `reaping stale engine on port ${port} before starting a fresh sidecar`,
      );
      killProcessOnPort(port);
      await delay(500);
    }

    const packagedBinary = getPackagedStageEngineBinaryPath();
    const sidecarEnv = await getSidecarEnv(port);
    let child: SidecarChildProcess;

    try {
      child = packagedBinary
        ? spawnPackagedEngine(packagedBinary, sidecarEnv)
        : spawnDevEngine(sidecarEnv);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown sidecar startup error.";
      this.status = { adopted: false, error: message, pid: null, port, state: "failed" };
      throw error;
    }

    this.child = child;
    this.status = { adopted: false, pid: child.pid ?? null, port, state: "starting" };
    logDesktopDebug(`sidecar spawned pid=${child.pid ?? "unknown"} after ${Date.now() - startedAt}ms`);

    child.stdout.on("data", (chunk: Buffer | string) => logSidecarOutput("stdout", chunk));
    child.stderr.on("data", (chunk: Buffer | string) => logSidecarOutput("stderr", chunk));
    const spawnError = new Promise<never>((_resolve, reject) => {
      child.once("error", reject);
    });

    child.once("exit", (code, signal) => {
      if (this.child !== child) {
        return;
      }

      if (this.status.state === "stopping") {
        return;
      }

      const error = `Stage Engine exited unexpectedly with code ${code ?? "null"} and signal ${signal ?? "null"}.`;
      this.child = null;
      this.status = {
        adopted: false,
        error,
        pid: null,
        port,
        state: "failed",
      };
      logDesktopWarn("stage-engine", error);
    });

    try {
      await Promise.race([waitForReadiness(port), spawnError]);
      this.status = { adopted: false, pid: child.pid ?? null, port, state: "ready" };
      logDesktopInfo("stage-engine", `ready on port ${port}`);
      logDesktopDebug(`sidecar ready in ${Date.now() - startedAt}ms`);
      this.markEngineActivity();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown sidecar startup error.";
      this.status = { adopted: false, error: message, pid: child.pid ?? null, port, state: "failed" };
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGTERM");
      }
      logDesktopDebug(`sidecar failed in ${Date.now() - startedAt}ms`);
      throw error;
    }

    return this.getStatus();
  }

  private async resetUnresponsiveReadyState() {
    this.clearIdleShutdownTimer();

    const child = this.child;
    this.child = null;

    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
      const exited = await Promise.race([
        waitForExit(child).then(() => true),
        delay(ENGINE_SHUTDOWN_TIMEOUT_MS).then(() => false),
      ]);

      if (!exited && child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
        await waitForExit(child);
      }
    } else if (this.status.adopted) {
      killProcessOnPort(this.status.port);
    }

    this.status = {
      adopted: false,
      error: `Stage Engine is not responding on port ${this.status.port}.`,
      pid: null,
      port: this.status.port,
      state: "stopped",
    };
  }

  async stop() {
    if (!this.stopPromise) {
      this.stopPromise = this.runStop().finally(() => {
        this.stopPromise = null;
      });
    }

    return this.stopPromise;
  }

  private async runStop() {
    this.clearIdleShutdownTimer();

    if (!this.child || this.status.adopted) {
      if (this.status.adopted) {
        killProcessOnPort(this.status.port);
      }
      this.status = {
        ...this.status,
        adopted: false,
        pid: null,
        state: this.status.state === "failed" ? "failed" : "stopped",
      };
      return this.getStatus();
    }

    const child = this.child;
    this.status = { ...this.status, state: "stopping" };
    child.kill("SIGTERM");

    const exited = await Promise.race([
      waitForExit(child).then(() => true),
      delay(ENGINE_SHUTDOWN_TIMEOUT_MS).then(() => false),
    ]);

    if (!exited && child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await waitForExit(child);
    }

    this.child = null;
    this.status = {
      adopted: false,
      pid: null,
      port: this.status.port,
      state: "stopped",
    };

    this.scheduleIdleShutdown();
    return this.getStatus();
  }

  private clearIdleShutdownTimer() {
    if (this.idleShutdownTimer) {
      clearTimeout(this.idleShutdownTimer);
      this.idleShutdownTimer = null;
    }
  }

  private scheduleIdleShutdown() {
    this.clearIdleShutdownTimer();

    if (this.idleShutdownHoldCount > 0) {
      return;
    }

    if (this.status.state !== "ready" || (!this.child && !this.status.adopted)) {
      return;
    }

    const idleForMs = Date.now() - this.lastEngineActivityAt;
    const remainingMs = ENGINE_IDLE_SHUTDOWN_MS - idleForMs;

    if (remainingMs <= 0) {
      void this.stopForIdle();
      return;
    }

    this.idleShutdownTimer = setTimeout(() => {
      void this.stopForIdle();
    }, remainingMs);

    if (typeof this.idleShutdownTimer.unref === "function") {
      this.idleShutdownTimer.unref();
    }
  }

  private async stopForIdle() {
    if (this.idleShutdownHoldCount > 0) {
      return;
    }

    if (Date.now() - this.lastEngineActivityAt < ENGINE_IDLE_SHUTDOWN_MS) {
      this.scheduleIdleShutdown();
      return;
    }

    if (this.status.state !== "ready" || this.status.adopted || !this.child) {
      return;
    }

    logDesktopDebug("sidecar idle shutdown after engine inactivity");
    logDesktopInfo("stage-engine", "stopping after idle timeout");
    await this.stop();

    if (this.idleShutdownHoldCount > 0) {
      return;
    }
  }
}

export function createSidecarSupervisor() {
  return new SidecarSupervisor();
}

function spawnPackagedEngine(binaryPath: string, env: NodeJS.ProcessEnv) {
  try {
    chmodSync(binaryPath, 0o755);
  } catch (error) {
    const message = error instanceof Error ? error.message : "chmod failed";
    try {
      accessSync(binaryPath, constants.X_OK);
      logDesktopDebug(`[stage-engine] could not chmod binary (${message}); continuing because it is executable`);
    } catch {
      throw new Error(`Stage Engine binary is not executable at ${binaryPath}.`);
    }
  }
  logDesktopInfo("stage-engine", `starting packaged binary at ${binaryPath}`);
  return spawn(binaryPath, [], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function spawnDevEngine(env: NodeJS.ProcessEnv) {
  const manifestPath = findStageEngineManifest();

  if (!existsSync(manifestPath)) {
    throw new Error(`Stage Engine manifest not found at ${manifestPath}.`);
  }

  logDesktopInfo("stage-engine", `starting dev cargo run (${manifestPath})`);
  return spawn("cargo", ["run", "--manifest-path", manifestPath], {
    cwd: dirname(manifestPath),
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
}
