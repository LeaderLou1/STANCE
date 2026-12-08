
import { NextResponse } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { createServerAdminClient } from "@/src/lib/serverSupabase";
import {
  consumeRateLimit,
  getAppUrl,
  getClientIp,
  verifyTurnstile,
} from "@/src/lib/reportSecurity";

export const runtime = "nodejs";

const MAX_BODY_BYTES = 16 * 1024;
const MAX_REQUESTS_PER_HOUR = 5;
const MAX_EMAILS_PER_ADDRESS_PER_HOUR = 3;
const EMAIL_VERIFICATION_MINUTES = 30;

type AdminClient = ReturnType<typeof createServerAdminClient>;

interface ReportPayload {
  title?: unknown;
  description?: unknown;
  category?: unknown;
  lat?: unknown;
  lng?: unknown;
  districtId?: unknown;
  reporterEmail?: unknown;
  photoPath?: unknown;
  captchaToken?: unknown;
}

type BodyReadResult =
  | { ok: true; text: string }
  | { ok: false; status: 400 | 413; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidNYCCoordinates(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= 40.4 &&
    lat <= 41.0 &&
    lng >= -74.3 &&
    lng <= -73.6
  );
}

function isValidEmail(email: string): boolean {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value,
  );
}

function getDistrictNumber(name: string): number | null {
  const match = name.match(/^Council District (\d{1,2})$/i);
  if (!match) return null;

  const number = Number(match[1]);

  return Number.isInteger(number) && number >= 1 && number <= 51
    ? number
    : null;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/**
 * Reads a request body without accumulating more than MAX_BODY_BYTES.
 * Content-Length is checked separately, but the stream limit remains
 * authoritative when the header is absent or inaccurate.
 */
async function readRequestBody(request: Request): Promise<BodyReadResult> {
  const declaredLength = request.headers.get("content-length");

  if (declaredLength !== null) {
    const normalizedLength = declaredLength.trim();

    if (!/^\d+$/.test(normalizedLength)) {
      return {
        ok: false,
        status: 400,
        error: "Invalid Content-Length header.",
      };
    }

    const length = Number(normalizedLength);

    if (!Number.isSafeInteger(length)) {
      return {
        ok: false,
        status: 400,
        error: "Invalid Content-Length header.",
      };
    }

    if (length > MAX_BODY_BYTES) {
      return {
        ok: false,
        status: 413,
        error: "Request body is too large.",
      };
    }
  }

  if (!request.body) {
    return { ok: true, text: "" };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;
      if (!value) continue;

      totalBytes += value.byteLength;

      if (totalBytes > MAX_BODY_BYTES) {
        try {
          await reader.cancel("Request body exceeds the allowed size.");
        } catch {
          // Cancellation is best-effort; the request is already rejected.
        }

        return {
          ok: false,
          status: 413,
          error: "Request body is too large.",
        };
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bodyBytes = new Uint8Array(totalBytes);
  let offset = 0;

  for (const chunk of chunks) {
    bodyBytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });

    return {
      ok: true,
      text: decoder.decode(bodyBytes),
    };
  } catch {
    return {
      ok: false,
      status: 400,
      error: "Request body must contain valid UTF-8.",
    };
  }
}

function escapeHtml(value: string): string {
  const entities: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };

  return value.replace(/[&<>"']/g, (character) => entities[character]);
}

async function sendVerificationEmail(
  email: string,
  verificationUrl: string
): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;

  if (!apiKey || !from) {
    console.error("Email service environment variables are missing.");
    return false;
  }

  const safeUrl = escapeHtml(verificationUrl);

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        from,
        to: [email],
        subject: "Verify your email to continue with your STANCE report",
        html: `
          <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;line-height:1.6">
            <h2>Verify your email address</h2>
            <p>We received a request to create a report through STANCE.</p>
            <p>Verify your email address to continue:</p>
            <p>
              <a href="${safeUrl}"
                 style="display:inline-block;padding:12px 20px;background:#111;color:#fff;text-decoration:none;border-radius:6px">
                Verify my email
              </a>
            </p>
            <p>This link expires in ${EMAIL_VERIFICATION_MINUTES} minutes.</p>
            <p>Your report has not been sent to any government official. You will have an opportunity to review and explicitly approve delivery separately.</p>
            <p>If you did not request this, you can ignore this email.</p>
          </div>
        `,
        text: [
          "Verify your email address to continue with your STANCE report:",
          verificationUrl,
          "",
          `This link expires in ${EMAIL_VERIFICATION_MINUTES} minutes.`,
          "Your report has not been sent to any government official.",
          "If you did not request this, ignore this email.",
        ].join("\n"),
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();

      console.error(
        "Resend email request failed:",
        response.status,
        errorText
      );

      return false;
    }

    return true;
  } catch (error) {
    console.error(
      "Resend email request threw:",
      error instanceof Error ? error.message : error
    );

    return false;
  }
}

async function deleteReport(
  supabase: AdminClient | null,
  id: string | null
): Promise<void> {
  if (!supabase || !id) return;

  const { error } = await supabase
    .from("reports")
    .delete()
    .eq("id", id);

  if (error) {
    console.error("Cleanup of unsent report failed:", error.message);
  }
}

const UNAVAILABLE = {
  error: "Report submission is temporarily unavailable.",
};

export async function POST(request: Request) {
  let supabase: AdminClient | null = null;
  let createdReportId: string | null = null;

  try {
    const hmacSecret = process.env.RATE_LIMIT_HMAC_SECRET;

    if (
      !hmacSecret ||
      hmacSecret.length < 32 ||
      !process.env.TURNSTILE_SECRET_KEY ||
      !process.env.RESEND_API_KEY ||
      !process.env.EMAIL_FROM
    ) {
      console.error(
        "Report submission is missing required environment variables."
      );

      return NextResponse.json(UNAVAILABLE, { status: 503 });
    }

    supabase = createServerAdminClient();

    const now = new Date();

    const windowStart = new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate(),
        now.getUTCHours()
      )
    );

    const ipResult = await consumeRateLimit(
      supabase,
      hmacSecret,
      "guest-report",
      getClientIp(request),
      MAX_REQUESTS_PER_HOUR,
      windowStart
    );

    if (ipResult === "error") {
      return NextResponse.json(UNAVAILABLE, { status: 503 });
    }

    if (ipResult === "limited") {
      return NextResponse.json(
        { error: "Too many submissions. Please try again later." },
        {
          status: 429,
          headers: { "Retry-After": "3600" },
        }
      );
    }

    // Enforce the body limit while reading, not after allocating the body.
    const bodyResult = await readRequestBody(request);

    if (!bodyResult.ok) {
      return NextResponse.json(
        { error: bodyResult.error },
        { status: bodyResult.status }
      );
    }

    let rawBody: unknown;

    try {
      rawBody = JSON.parse(bodyResult.text);
    } catch {
      return NextResponse.json(
        { error: "Request body must contain valid JSON." },
        { status: 400 }
      );
    }

    if (!isRecord(rawBody)) {
      return NextResponse.json(
        { error: "Invalid report payload." },
        { status: 400 }
      );
    }

    const body = rawBody as ReportPayload;

    if (
      typeof body.title !== "string" ||
      typeof body.description !== "string" ||
      typeof body.category !== "string" ||
      typeof body.reporterEmail !== "string" ||
      typeof body.lat !== "number" ||
      typeof body.lng !== "number" ||
      typeof body.districtId !== "string" ||
      typeof body.captchaToken !== "string" ||
      (body.photoPath !== undefined &&
        body.photoPath !== null &&
        typeof body.photoPath !== "string")
    ) {
      return NextResponse.json(
        { error: "One or more required fields have invalid types." },
        { status: 400 }
      );
    }

    const title = body.title.trim();
    const description = body.description.trim();
    const category = body.category.trim();
    const reporterEmail = body.reporterEmail.trim().toLowerCase();
    const submittedDistrictId = body.districtId.trim();
    const { lat, lng } = body;

    if (title.length < 5 || title.length > 120) {
      return NextResponse.json(
        { error: "Title must be 5 to 120 characters." },
        { status: 400 }
      );
    }

    if (description.length < 10 || description.length > 2000) {
      return NextResponse.json(
        { error: "Description must be 10 to 2,000 characters." },
        { status: 400 }
      );
    }

    if (category.length < 2 || category.length > 80) {
      return NextResponse.json(
        { error: "Category must be 2 to 80 characters." },
        { status: 400 }
      );
    }

    if (!isValidEmail(reporterEmail)) {
      return NextResponse.json(
        { error: "A valid email address is required." },
        { status: 400 }
      );
    }

    if (!isValidNYCCoordinates(lat, lng)) {
      return NextResponse.json(
        { error: "A valid NYC location coordinate is required." },
        { status: 400 }
      );
    }

    if (!isUuid(submittedDistrictId)) {
      return NextResponse.json(
        { error: "Select a verified Council District before submitting." },
        { status: 400 },
      );
    }

    const photoPath =
      typeof body.photoPath === "string" && body.photoPath.trim()
        ? body.photoPath.trim()
        : null;

    if (
      photoPath &&
      !/^report-uploads\/[0-9a-f-]{36}\.(?:jpg|png|webp)$/i.test(photoPath)
    ) {
      return NextResponse.json(
        { error: "Upload a valid report photo before submitting." },
        { status: 400 }
      );
    }

    if (!body.captchaToken.trim()) {
      return NextResponse.json(
        { error: "Please complete the security check." },
        { status: 400 }
      );
    }

    const appUrl = getAppUrl();

    const captchaValid = await verifyTurnstile(
      body.captchaToken,
      appUrl.hostname
    );

    if (!captchaValid) {
      return NextResponse.json(
        { error: "Security verification failed. Please try again." },
        { status: 403 }
      );
    }

    if (photoPath) {
      const { data: upload, error: uploadError } = await supabase
        .from("report_uploads")
        .select("id")
        .eq("storage_path", photoPath)
        .is("report_id", null)
        .gt("expires_at", new Date().toISOString())
        .maybeSingle();

      if (uploadError) {
        console.error("Report upload verification failed:", uploadError.message);
        return NextResponse.json(UNAVAILABLE, { status: 503 });
      }

      if (!upload) {
        return NextResponse.json(
          { error: "The image upload expired. Please attach it again." },
          { status: 400 }
        );
      }

      const fileName = photoPath.split("/").at(-1);
      const { data: files, error: storageError } = await supabase.storage
        .from("report-media")
        .list("report-uploads", { search: fileName, limit: 5 });

      if (storageError) {
        console.error("Report image lookup failed:", storageError.message);
        return NextResponse.json(UNAVAILABLE, { status: 503 });
      }

      const file = files?.find((entry) => entry.name === fileName);
      if (
        !file?.metadata ||
        typeof file.metadata.size !== "number" ||
        file.metadata.size < 1 ||
        file.metadata.size > 10 * 1024 * 1024 ||
        !["image/jpeg", "image/png", "image/webp"].includes(
          file.metadata.mimetype ?? ""
        )
      ) {
        return NextResponse.json(
          { error: "The uploaded image is missing or is not a supported image." },
          { status: 400 }
        );
      }
    }

    // Per-address limit, so the form cannot be used to flood one inbox.
    const emailResult = await consumeRateLimit(
      supabase,
      hmacSecret,
      "guest-report-email",
      reporterEmail,
      MAX_EMAILS_PER_ADDRESS_PER_HOUR,
      windowStart
    );

    if (emailResult === "error") {
      return NextResponse.json(UNAVAILABLE, { status: 503 });
    }

    if (emailResult === "limited") {
      return NextResponse.json(
        {
          error:
            "Too many submissions for this email address. Please try again later.",
        },
        {
          status: 429,
          headers: { "Retry-After": "3600" },
        }
      );
    }

    // Resolve the district from geographic boundaries, never ZIP code.
    const { data: districtId, error: districtLookupError } =
      await supabase.rpc("resolve_district_for_point", {
        p_lat: lat,
        p_lng: lng,
      });

    if (districtLookupError) {
      console.error(
        "District resolution failed:",
        districtLookupError.message
      );

      return NextResponse.json(
        { error: "Unable to determine the council district." },
        { status: 503 }
      );
    }

    if (typeof districtId !== "string") {
      return NextResponse.json(
        {
          error:
            "This location could not be matched to an NYC council district.",
        },
        { status: 422 }
      );
    }

    if (districtId !== submittedDistrictId) {
      return NextResponse.json(
        {
          error:
            "The selected location changed after district verification. Please select the address again.",
        },
        { status: 409 },
      );
    }

    const { data: district, error: districtError } = await supabase
      .from("districts")
      .select("id, name, jurisdiction")
      .eq("id", districtId)
      .eq("jurisdiction", "New York City")
      .maybeSingle();

    if (districtError) {
      console.error(
        "District verification failed:",
        districtError.message
      );

      return NextResponse.json(
        { error: "Unable to retrieve the verified Council District." },
        { status: 503 }
      );
    }

    if (!district) {
      return NextResponse.json(
        { error: "The verified Council District is no longer available. Please select the address again." },
        { status: 409 },
      );
    }

    const { data: pilotDistrict, error: pilotDistrictError } = await supabase
      .from("districts")
      .select("pilot_active")
      .eq("id", district.id)
      .maybeSingle();

    if (pilotDistrictError || !pilotDistrict) {
      console.error(
        "Pilot district configuration lookup failed:",
        pilotDistrictError?.message ?? "The district record was not found.",
      );
      return NextResponse.json(
        {
          error:
            "Report submissions are not fully configured yet. Please try again later.",
        },
        { status: 503 },
      );
    }

    if (!pilotDistrict.pilot_active) {
      return NextResponse.json(
        { error: "Report submissions are not available in this district yet." },
        { status: 422 },
      );
    }

    const { count: assignedPartnerCount, error: partnerLookupError } =
      await supabase
        .from("profiles")
        .select("id", { count: "exact", head: true })
        .eq("district_id", district.id)
        .eq("role", "representative");

    if (partnerLookupError) {
      console.error(
        "Pilot partner lookup failed:",
        partnerLookupError.message,
      );
      return NextResponse.json(UNAVAILABLE, { status: 503 });
    }

    if (!assignedPartnerCount) {
      return NextResponse.json(
        { error: "Report submissions are not available in this district yet." },
        { status: 422 },
      );
    }

    const districtNumber = getDistrictNumber(district.name);

    if (districtNumber === null) {
      console.error("Unexpected district name:", district.name);

      return NextResponse.json(
        { error: "The matched district is not configured correctly." },
        { status: 503 }
      );
    }

    // Independent high-entropy tokens. Only hashes are stored.
    const statusToken = randomBytes(32).toString("hex");
    const verificationToken = randomBytes(32).toString("hex");

    const verificationExpiresAt = new Date(
      Date.now() + EMAIL_VERIFICATION_MINUTES * 60 * 1000
    ).toISOString();

    const { data: report, error: reportError } = await supabase
      .from("reports")
      .insert({
        title,
        description,
        category,
        district_number: districtNumber,
        district_id: district.id,
        lat,
        lng,
        reporter_email: reporterEmail,
        status: "Pending Email Verification",
        status_token_hash: sha256(statusToken),
        email_verification_token_hash: sha256(verificationToken),
        email_verification_expires_at: verificationExpiresAt,
        reporter_email_verified_at: null,
        resident_approved_at: null,
        photo_path: photoPath,
      })
      .select("id, status, district_number, created_at")
      .single();

    if (reportError || !report) {
      console.error("Report creation failed:", reportError?.message);

      return NextResponse.json(
        { error: "Unable to save your report. Please try again." },
        { status: 500 }
      );
    }

    createdReportId = report.id;

    if (photoPath) {
      const { data: claimedUpload, error: claimError } = await supabase
        .from("report_uploads")
        .update({ report_id: report.id })
        .eq("storage_path", photoPath)
        .is("report_id", null)
        .gt("expires_at", new Date().toISOString())
        .select("id")
        .maybeSingle();

      if (claimError || !claimedUpload) {
        console.error(
          "Claiming report photo failed:",
          claimError?.message ?? "The upload was already claimed."
        );
        await deleteReport(supabase, createdReportId);
        createdReportId = null;
        return NextResponse.json(
          { error: "The image upload expired. Please attach it again." },
          { status: 409 }
        );
      }
    }

    const { error: eventError } = await supabase
      .from("report_status_events")
      .insert({
        report_id: report.id,
        status: report.status,
      });

    if (eventError) {
      throw new Error(`Unable to record report creation: ${eventError.message}`);
    }

    const verificationUrl = new URL("/reports/verify", appUrl.origin);
    verificationUrl.searchParams.set("token", verificationToken);
    verificationUrl.searchParams.set("status", statusToken);

    const emailSent = await sendVerificationEmail(
      reporterEmail,
      verificationUrl.toString()
    );

    if (!emailSent) {
      // Do not leave a report behind when its verification email failed.
      await deleteReport(supabase, createdReportId);
      createdReportId = null;

      return NextResponse.json(
        {
          error:
            "We could not send the verification email. Please try again later.",
        },
        { status: 502 }
      );
    }

    return NextResponse.json(
      {
        success: true,
        reportId: report.id,
        status: report.status,
        districtNumber: report.district_number,
        createdAt: report.created_at,
        message:
          "Your report is saved pending email verification. Check your inbox for a verification link. It has not been sent to an official.",
      },
      { status: 201 }
    );
  } catch (error: unknown) {
    console.error(
      "Report creation failed:",
      error instanceof Error ? error.message : error
    );

    // Anything thrown after the insert must not leave an unverified report
    // (and its email address) behind.
    await deleteReport(supabase, createdReportId);

    return NextResponse.json(
      { error: "Unable to submit your report. Please try again later." },
      { status: 500 }
    );
  }
}
