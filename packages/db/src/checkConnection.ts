import { loadRootEnv } from "./loadEnv.js";

loadRootEnv();

function redactError(err: unknown): string {
  const raw = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return raw
    .replace(/postgres(?:ql)?:\/\/\S+/gi, "[REDACTED_DATABASE_URL]")
    .replace(/([a-z0-9-]+\.)*neon\.tech\S*/gi, "[REDACTED_HOST]");
}

async function main() {
  const { prisma } = await import("./index.js");
  try {
    const rows = await prisma.$queryRaw<Array<{ ok: number }>>`SELECT 1 AS ok`;
    const value = rows[0]?.ok ?? null;
    console.log(
      JSON.stringify({
        connected: value === 1,
        select1Result: value,
      }),
    );
  } catch (err) {
    console.error(
      JSON.stringify({
        connected: false,
        error: redactError(err),
      }),
    );
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

void main();
