import "server-only";

import { createHmac } from "node:crypto";
import { createServerAdminClient } from "@/src/lib/serverSupabase";

const EXTERNAL_TIMEOUT_MS = 8000;

interface TurnstileResponse {
  success?: boolean;
  hostname?: string;
}

type AdminClient = ReturnType<typeof createServerAdminClient>;
export type RateLimitResult = "allowed" | "limited" | "error";

export function getClientIp(request: Request): string {
  const realIp = request.headers.get("x-real-ip")?.trim();

  if (realIp) return realIp;

  const forwardedFor = request.headers.get("x-forwarded-for");

  if (forwardedFor) return forwardedFor.split(",")[0].trim();

  return "unknown";
}

export function getAppUrl(): URL {
  const configuredUrl = process.env.APP_URL;

  if (!configuredUrl) {
    throw new Error("APP_URL is not configured.");
  }

  const url = new URL(configuredUrl);
  const extraHosts = (process.env.APP_URL_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);

  const allowedHosts = new Set([
    "localhost",
    "127.0.0.1",
    "thestanceapp.com",
    "www.thestanceapp.com",
    ...extraHosts,
  ]);

  if (!allowedHosts.has(url.hostname.toLowerCase())) {
    throw new Error("APP_URL hostname is not allowed.");
  }

  const isLocal =
    url.hostname === "localhost" || url.hostname === "127.0.0.1";

  if (
    url.protocol !== "https:" &&
    !(url.protocol === "http:" && isLocal)
  ) {
    throw new Error("APP_URL must use HTTPS outside local development.");
  }

  return url;
}

export async function verifyTurnstile(
  token: string,
  expectedHostname: string,
): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;

  if (!secret || !token) return false;

  const formData = new URLSearchParams();
  formData.set("secret", secret);
  formData.set("response", token);

  try {
    const response = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: formData.toString(),
        cache: "no-store",
        signal: AbortSignal.timeout(EXTERNAL_TIMEOUT_MS),
      },
    );

    if (!response.ok) return false;

    const result = (await response.json()) as TurnstileResponse;

    return (
      result.success === true &&
      result.hostname?.toLowerCase() === expectedHostname.toLowerCase()
    );
  } catch (error: unknown) {
    console.error(
      "Turnstile verification failed:",
      error instanceof Error ? error.message : error,
    );

    return false;
  }
}

export async function consumeRateLimit(
  supabase: AdminClient,
  hmacSecret: string,
  scope: string,
  subject: string,
  maxRequests: number,
  windowStart: Date,
): Promise<RateLimitResult> {
  const rateKey = createHmac("sha256", hmacSecret)
    .update(`${scope}:${subject}`)
    .digest("hex");

  const { data, error } = await supabase.rpc("check_report_rate_limit", {
    p_rate_key: rateKey,
    p_window_start: windowStart.toISOString(),
    p_max_requests: maxRequests,
  });

  if (error) {
    console.error("Rate-limit check failed:", error.message);
    return "error";
  }

  return data === true ? "allowed" : "limited";
}
