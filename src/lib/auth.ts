import "server-only";

import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { db } from "@/lib/db";
import { sendAccountEmail } from "@/lib/email";
import { redisRateLimitStorage } from "@/lib/rate-limit-storage";

const secret = process.env.BETTER_AUTH_SECRET;
if (!secret || secret.length < 32) {
  throw new Error("BETTER_AUTH_SECRET must be set to a random value of at least 32 characters.");
}

const redisUrl = process.env.REDIS_URL?.trim();
const trustedProxies = (process.env.TRUSTED_PROXY_IPS ?? "").split(",").map((ip) => ip.trim()).filter(Boolean);

export const auth = betterAuth({
  secret,
  database: prismaAdapter(db, { provider: "sqlite" }),
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    autoSignIn: false,
    minPasswordLength: 12,
    maxPasswordLength: 128,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }) => {
      await sendAccountEmail(user.email, "Reset your NutriMetrics password",
        "We received a request to reset your NutriMetrics password. This link expires in one hour.", url);
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    sendOnSignIn: true,
    autoSignInAfterVerification: true,
    sendVerificationEmail: async ({ user, url }) => {
      await sendAccountEmail(user.email, "Verify your NutriMetrics email",
        "Verify your email address to activate your NutriMetrics account. This link expires in one hour.", url);
    },
  },
  rateLimit: {
    enabled: true,
    ...(redisUrl
      ? { customStorage: redisRateLimitStorage }
      : { storage: "memory" as const }),
    customRules: {
      "/sign-in/email": { window: 60, max: 5 },
      "/sign-up/email": { window: 60, max: 5 },
      "/request-password-reset": { window: 60, max: 3 },
      "/send-verification-email": { window: 60, max: 3 },
    },
  },
  user: {
    deleteUser: {
      enabled: true,
      sendDeleteAccountVerification: async ({ user, url }) => {
        await sendAccountEmail(user.email, "Confirm NutriMetrics account deletion",
          "We received a request to delete your NutriMetrics account and its data. Open this link in the same signed-in browser. The link expires in 24 hours.", url);
      },
    },
  },
  advanced: {
    ipAddress: {
      ipAddressHeaders: trustedProxies.length ? ["x-forwarded-for"] : [],
      trustedProxies,
    },
  },
});
