import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Resolves the monorepo root `.env` path relative to `packages/db/src/loadEnv.ts`
 * so both Prisma CLI and runtime scripts load the exact same file regardless of cwd.
 */
export const ROOT_ENV_PATH = path.resolve(__dirname, "../../../.env");

let loaded = false;

/**
 * Zero-dependency loader for the root `.env` file.
 * Existing `process.env` values always take precedence (never overwritten).
 * Never logs or exposes any variable values.
 */
export function loadRootEnv(envPath: string = ROOT_ENV_PATH): void {
  if (loaded) return;
  loaded = true;

  if (!fs.existsSync(envPath)) {
    return;
  }

  const content = fs.readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;

    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (key && !(key in process.env)) {
      process.env[key] = value;
    }
  }
}
