import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { homedir } from "node:os";
import { join } from "node:path";

const COMMON_CLI_PATHS = [
  "/opt/homebrew/bin",
  "/usr/local/bin",
  join(homedir(), ".local", "bin"),
  join(homedir(), ".npm-global", "bin"),
];

const MARKER = "__STAGE_PATH__";
let shellPath: Promise<string[]> | undefined;

/**
 * The PATH the user's Terminal has. An app opened from the Dock gets a bare PATH, so Claude Code or Codex
 * installed through nvm, Volta, bun, pnpm and the like wasn't found. Read once, off the main thread; the markers
 * skip shell noise.
 */
function loginShellPath(): Promise<string[]> {
  shellPath ??= promisify(execFile)(process.env.SHELL || "/bin/zsh", ["-ilc", `printf '${MARKER}%s${MARKER}' "$PATH"`], {
    encoding: "utf8",
    timeout: 5000,
  }).then(
    ({ stdout }) => (stdout.split(MARKER)[1] ?? "").split(":").filter(Boolean),
    () => [],
  );
  return shellPath;
}

export async function augmentPathForProviderClis(pathValue: string | undefined): Promise<string> {
  const existing = (pathValue ?? "").split(":").filter(Boolean);
  // The fixed folders stay even when missing, so a CLI Stage installs after launch is found too.
  return [...new Set([...(await loginShellPath()), ...COMMON_CLI_PATHS, ...existing])].join(":");
}
