import { spawnSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { existsSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const root = process.cwd();
const port = Number(process.env.PLAYWRIGHT_PORT ?? randomInt(42000, 52000));
const file = join(tmpdir(), `nutrimetrics-browser-${port}.db`);
const result = spawnSync(process.execPath, [
  join(root, "node_modules", "@playwright", "test", "cli.js"), "test",
], {
  cwd: root,
  env: { ...process.env, PLAYWRIGHT_PORT: String(port) },
  stdio: "inherit",
});

for (const suffix of ["", "-journal", "-wal", "-shm"]) {
  const path = file + suffix;
  if (existsSync(path)) unlinkSync(path);
}

if (result.error) {
  console.error("Could not run Playwright browser tests.", result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
