import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { parseEnv } from "util";

/**
 * Settings from files, loaded once when the server starts. react-router-serve does not read .env by itself.
 *
 * .env             written by hand; real environment variables win over it
 * data/config.env  the setup wizard's choices. In the data volume, so they survive a new container, and they win over
 *                  everything else: choosing MySQL in the wizard must not turn back into SQLite after a restart
 */
const configFile = join(process.cwd(), "data", "config.env");

function load(file: string, override: boolean) {
  if (!existsSync(file)) return;
  for (const [key, value] of Object.entries(parseEnv(readFileSync(file, "utf8")))) {
    if (value !== undefined && (override || process.env[key] === undefined)) process.env[key] = value;
  }
}

try {
  load(join(process.cwd(), ".env"), false);
  load(configFile, true);
} catch (err: any) {
  console.warn("[rxshare] Could not read the settings file:", err?.message);
}

/** Applies settings now and keeps the ones that differ from the environment for the next start. */
export function saveConfig(values: Record<string, string>): void {
  const changed = Object.entries(values).filter(([key, value]) => (process.env[key] ?? "") !== value);
  if (changed.length === 0) return;
  const quote = (v: string) => (/^[\w.:/@+-]*$/.test(v) ? v : v.includes("'") ? `"${v}"` : `'${v}'`);
  mkdirSync(dirname(configFile), { recursive: true });
  writeFileSync(
    configFile,
    `# Chosen in the setup wizard. These win over environment variables; delete a line to go back to those.\n${changed.map(([k, v]) => `${k}=${quote(v)}`).join("\n")}\n`,
    { mode: 0o600 }
  );
  for (const [key, value] of changed) process.env[key] = value;
}
