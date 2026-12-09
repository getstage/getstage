import { execFile, spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import type { ProviderId } from "@stage/data-ops/contracts";
import { augmentPathForProviderClis } from "./cli-path";

const execFileAsync = promisify(execFile);

// The official installers and browser logins, run for the user so nobody needs Terminal.
const SETUP: Record<ProviderId, { installer: string; loggedIn: string[]; login: string[] }> = {
  claude: { installer: "curl -fsSL https://claude.ai/install.sh | bash", loggedIn: ["auth", "status"], login: ["auth", "login", "--claudeai"] },
  codex: { installer: "curl -fsSL https://chatgpt.com/codex/install.sh | sh", loggedIn: ["login", "status"], login: ["login"] },
};

const INSTALL_TIMEOUT_MS = 5 * 60 * 1000;
const LOGIN_TIMEOUT_MS = 10 * 60 * 1000;
const logins = new Map<ProviderId, ChildProcess>();
const setups = new Map<ProviderId, Promise<void>>();

type Env = NodeJS.ProcessEnv;

async function findBinary(id: ProviderId, env: Env): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("/usr/bin/which", [id], { env });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

async function isLoggedIn(id: ProviderId, binary: string, env: Env) {
  try {
    const { stdout } = await execFileAsync(binary, SETUP[id].loggedIn, { env, timeout: 15_000 });
    // Claude answers JSON ({"loggedIn": …}); Codex exits 0 only when logged in.
    return id === "codex" || JSON.parse(stdout).loggedIn === true;
  } catch {
    return false;
  }
}

/**
 * Installs the CLI when it's missing and starts its browser login when it isn't logged in. The login keeps
 * running in the background until the user clicks Allow; the setup screen sees it through its status checks.
 * A second call while one is running (the screen reopened) joins it instead of installing or logging in twice.
 */
export function setUpProviderCli(id: ProviderId): Promise<void> {
  let setup = setups.get(id);
  if (!setup) {
    setup = runSetup(id).finally(() => setups.delete(id));
    setups.set(id, setup);
  }
  return setup;
}

async function runSetup(id: ProviderId): Promise<void> {
  const env = { ...process.env, PATH: await augmentPathForProviderClis(process.env.PATH) };
  let binary = await findBinary(id, env);
  if (!binary) {
    await execFileAsync("/bin/bash", ["-c", SETUP[id].installer], { env, timeout: INSTALL_TIMEOUT_MS });
    binary = await findBinary(id, env);
    if (!binary) throw new Error(`${id} was installed but Stage can't find it yet.`);
  }
  if (logins.has(id) || (await isLoggedIn(id, binary, env))) return;

  const login: ChildProcess = spawn(binary, SETUP[id].login, { env, stdio: "ignore" });
  logins.set(id, login);
  const timer = setTimeout(() => login.kill(), LOGIN_TIMEOUT_MS);
  login.once("exit", () => {
    clearTimeout(timer);
    logins.delete(id);
  });
  login.once("error", () => logins.delete(id));
}
