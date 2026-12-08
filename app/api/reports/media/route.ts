import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { createServerAdminClient } from "@/src/lib/serverSupabase";
import { readBoundedJson } from "@/src/lib/requestBody";
import {
  consumeRateLimit,
  getAppUrl,
  getClientIp,
  verifyTurnstile,
} from "@/src/lib/reportSecurity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 2048;
const MAX_REQUESTS_PER_HOUR = 5;
const IMAGE_TYPES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
} as const;

interface UploadRequest {
  captchaToken?: unknown;
  contentType?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function POST(request: Request) {
  try {
    const bodyResult = await readBoundedJson(request, MAX_BODY_BYTES);
    if (!bodyResult.ok) {
      return NextResponse.json(
        { error: bodyResult.error },
        { status: bodyResult.status },
      );
    }

    const rawBody = bodyResult.value;
    if (!isRecord(rawBody)) {
      return NextResponse.json(
        { error: "A valid upload request is required." },
        { status: 400 },
      );
    }

    const body = rawBody as UploadRequest;
    if (
      typeof body.captchaToken !== "string" ||
      typeof body.contentType !== "string" ||
      !Object.hasOwn(IMAGE_TYPES, body.contentType)
    ) {
      return NextResponse.json(
        { error: "Choose a JPG, PNG, or WebP image and complete the security check." },
        { status: 400 },
      );
    }

    const hmacSecret = process.env.RATE_LIMIT_HMAC_SECRET;
    if (!hmacSecret || hmacSecret.length < 32) {
      console.error("Report upload rate-limit secret is missing or too short.");
      return NextResponse.json(
        { error: "Image uploads are temporarily unavailable." },
        { status: 503 },
      );
    }

    const supabase = createServerAdminClient();
    const now = new Date();
    const windowStart = new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate(),
        now.getUTCHours(),
      ),
    );

    const limitResult = await consumeRateLimit(
      supabase,
      hmacSecret,
      "guest-report-media",
      getClientIp(request),
      MAX_REQUESTS_PER_HOUR,
      windowStart,
    );

    if (limitResult === "error") {
      return NextResponse.json(
        { error: "Image uploads are temporarily unavailable." },
        { status: 503 },
      );
    }

    if (limitResult === "limited") {
      return NextResponse.json(
        { error: "Too many image uploads. Please try again later." },
        { status: 429, headers: { "Retry-After": "3600" } },
      );
    }

    const appUrl = getAppUrl();
    if (!(await verifyTurnstile(body.captchaToken, appUrl.hostname))) {
      return NextResponse.json(
        { error: "Security verification failed. Please try again." },
        { status: 403 },
      );
    }

    const extension = IMAGE_TYPES[body.contentType as keyof typeof IMAGE_TYPES];
    const storagePath = `report-uploads/${randomUUID()}.${extension}`;
    const { data: signedUpload, error: signedUploadError } =
      await supabase.storage
        .from("report-media")
        .createSignedUploadUrl(storagePath);

    if (signedUploadError || !signedUpload) {
      console.error(
        "Creating signed report upload failed:",
        signedUploadError?.message,
      );
      return NextResponse.json(
        { error: "Unable to prepare the image upload." },
        { status: 503 },
      );
    }

    const { error: recordError } = await supabase
      .from("report_uploads")
      .insert({
        storage_path: storagePath,
        expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      });

    if (recordError) {
      console.error("Recording signed report upload failed:", recordError.message);
      return NextResponse.json(
        { error: "Unable to prepare the image upload." },
        { status: 503 },
      );
    }

    return NextResponse.json(
      {
        path: signedUpload.path,
        token: signedUpload.token,
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  } catch (error: unknown) {
    console.error(
      "Report upload initialization failed:",
      error instanceof Error ? error.message : error,
    );
    return NextResponse.json(
      { error: "Unable to prepare the image upload." },
      { status: 500 },
    );
  }
}
