import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

export async function createTestDatabase() {
  if (!process.env.TEST_DATABASE_URL) {
    throw new Error("TEST_DATABASE_URL must point to a MySQL server with CREATE and DROP DATABASE privileges.");
  }
  const url = new URL(process.env.TEST_DATABASE_URL);
  if (url.protocol !== "mysql:") throw new Error("TEST_DATABASE_URL must be a MySQL URL.");
  const admin = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  const name = `nutrimetrics_test_${randomUUID().replaceAll("-", "")}`;
  let created = false;
  async function cleanup() {
    try {
      if (created) {
        await admin.$executeRawUnsafe(`DROP DATABASE \`${name}\``);
        created = false;
      }
    } finally {
      await admin.$disconnect();
    }
  }
  try {
    await admin.$executeRawUnsafe(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4`);
    created = true;
    url.pathname = `/${name}`;
    const databaseUrl = url.toString();
    execFileSync(process.execPath, [join(process.cwd(), "node_modules", "prisma", "build", "index.js"), "migrate", "deploy"], {
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: "inherit",
    });
    return { databaseUrl, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
