import "server-only";

import nodemailer from "nodemailer";

let transporter: ReturnType<typeof nodemailer.createTransport> | undefined;

function getTransporter() {
  if (transporter) return transporter;
  const host = process.env.SMTP_HOST?.trim();
  const port = Number(process.env.SMTP_PORT ?? "587");
  const user = process.env.SMTP_USER;
  const password = process.env.SMTP_PASSWORD;
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535 ||
      !user || !password || !process.env.EMAIL_FROM?.trim()) {
    throw new Error("SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, and EMAIL_FROM must be configured.");
  }
  transporter = nodemailer.createTransport({
    host,
    port,
    secure: process.env.SMTP_SECURE === "true",
    auth: { user, pass: password },
  });
  return transporter;
}

export async function sendAccountEmail(to: string, subject: string, message: string, url: string) {
  const from = process.env.EMAIL_FROM?.trim();
  if (!from) throw new Error("EMAIL_FROM must be configured.");
  await getTransporter().sendMail({ from, to, subject, text: `${message}\n\n${url}` });
}
