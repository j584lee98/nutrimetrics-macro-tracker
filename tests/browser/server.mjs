import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { startMockSmtp } from "../mock-smtp.mjs";

const root = process.cwd();
const port = Number(process.env.PLAYWRIGHT_PORT ?? 4173);
const databaseUrl = process.env.BROWSER_DATABASE_URL;
if (!databaseUrl) throw new Error("Run browser tests with npm run test:browser.");
const smtp = await startMockSmtp({
  smtpPort: Number(process.env.MOCK_SMTP_PORT),
  httpPort: Number(process.env.MOCK_SMTP_API_PORT),
});
const env = {
  ...process.env,
  DATABASE_URL: databaseUrl,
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

const server = spawn(process.execPath, [
  "--require", join(root, "tests", "mock-usda.cjs"),
  join(root, "node_modules", "next", "dist", "bin", "next"),
  "start", "-p", String(port),
], { cwd: root, env, stdio: "inherit" });
server.once("error", async (error) => {
  console.error("Could not start the browser-test server.", error);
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
server.once("exit", async (code) => {
  await smtp.close();
  process.exit(code ?? 0);
});
