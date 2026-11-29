import "server-only";

import { setTimeout as delay } from "node:timers/promises";

export const USDA_TIMEOUT_MS = 16000;

const RETRY_DELAYS = [250, 750];
const DNS_RETRY_DELAYS = [5000, 5000];
const TRANSIENT_NETWORK_CODES = new Set([
  "EAI_AGAIN", "ENOTFOUND", "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE",
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET",
]);

export function usdaNetworkCode(cause: unknown): string | undefined {
  if (!(cause instanceof Error) || typeof cause.cause !== "object" || cause.cause === null ||
      !("code" in cause.cause) || typeof cause.cause.code !== "string") return undefined;
  return TRANSIENT_NETWORK_CODES.has(cause.cause.code) ? cause.cause.code : undefined;
}

export async function requestUsda(url: string, init: RequestInit, signal: AbortSignal): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    let retryDelay = RETRY_DELAYS[attempt];
    try {
      const response = await fetch(url, { ...init, signal });
      if (attempt >= RETRY_DELAYS.length || ![502, 503, 504].includes(response.status)) return response;
      await response.body?.cancel();
    } catch (cause) {
      if (signal.aborted) throw signal.reason;
      const code = usdaNetworkCode(cause);
      if (attempt >= RETRY_DELAYS.length || !code) throw cause;
      if (code === "EAI_AGAIN" || code === "ENOTFOUND") retryDelay = DNS_RETRY_DELAYS[attempt];
    }
    await delay(retryDelay, undefined, { signal });
  }
}
