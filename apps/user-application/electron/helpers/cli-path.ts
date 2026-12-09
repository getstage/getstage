import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const COMMON_CLI_PATHS = [
  "/opt/homebrew/bin",
  "/usr/local/bin",
  join(homedir(), ".local", "bin"),
  join(homedir(), ".npm-global", "bin"),
];

const MARKER = "__STAGE_PATH__";
let shellPath: string[] | undefined;

/**
 * The PATH the user's Terminal has. An app opened from the Dock gets a bare PATH, so Claude Code or Codex
 * installed through nvm, Volta, bun, pnpm and the like wasn't found. Read once; the markers skip shell noise.
 */
function loginShellPath(): string[] {
  if (shellPath) return shellPath;
  try {
    const output = execFileSync(process.env.SHELL || "/bin/zsh", ["-ilc", `printf '${MARKER}%s${MARKER}' "$PATH"`], {
      encoding: "utf8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    shellPath = (output.split(MARKER)[1] ?? "").split(":").filter(Boolean);
  } catch {
    shellPath = [];
  }
  return shellPath;
}

export function augmentPathForProviderClis(pathValue: string | undefined): string {
  const existing = (pathValue ?? "").split(":").filter(Boolean);
  const extra = [...loginShellPath(), ...COMMON_CLI_PATHS.filter((candidate) => existsSync(candidate))];
  return [...new Set([...extra, ...existing])].join(":");
}
