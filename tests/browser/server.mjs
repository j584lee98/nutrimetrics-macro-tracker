import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { startMockSmtp } from "../mock-smtp.mjs";

const root = process.cwd();
const port = Number(process.env.PLAYWRIGHT_PORT ?? 4173);
const file = join(tmpdir(), `nutrimetrics-browser-${port}.db`);
const smtp = await startMockSmtp({
  smtpPort: Number(process.env.MOCK_SMTP_PORT),
  httpPort: Number(process.env.MOCK_SMTP_API_PORT),
});
const env = {
  ...process.env,
  DATABASE_URL: `file:${file}`,
  BETTER_AUTH_URL: `http://127.0.0.1:${port}`,
  BETTER_AUTH_SECRET: randomBytes(32).toString("base64"),
  USDA_API_KEY: "test-usda-key",
  SMTP_HOST: "127.0.0.1",
  SMTP_PORT: String(smtp.smtpPort),
  SMTP_SECURE: "false",
  SMTP_USER: "test-user",
  SMTP_PASSWORD: "test-password",
  EMAIL_FROM: "NutriMetrics <test@example.test>",
};

function cleanDatabase() {
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    const path = file + suffix;
    if (existsSync(path)) unlinkSync(path);
  }
}

cleanDatabase();
const migration = spawnSync(process.execPath, [
  join(root, "node_modules", "prisma", "build", "index.js"), "migrate", "deploy",
], { cwd: root, env, stdio: "inherit" });
if (migration.status !== 0) {
  cleanDatabase();
  await smtp.close();
  process.exit(migration.status ?? 1);
}

const server = spawn(process.execPath, [
  "--require", join(root, "tests", "mock-usda.cjs"),
  join(root, "node_modules", "next", "dist", "bin", "next"),
  "start", "-p", String(port),
], { cwd: root, env, stdio: "inherit" });
server.once("error", async (error) => {
  console.error("Could not start the browser-test server.", error);
  cleanDatabase();
  await smtp.close();
  process.exit(1);
});

let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  if (server.exitCode === null) server.kill();
}

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
server.once("exit", (code) => {
  cleanDatabase();
  void smtp.close();
  process.exit(code ?? 0);
});
