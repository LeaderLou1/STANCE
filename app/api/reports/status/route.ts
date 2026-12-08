import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { readBoundedJson } from "@/src/lib/requestBody";
import { createServerAdminClient } from "@/src/lib/serverSupabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TOKEN_PATTERN = /^[0-9a-f]{64}$/;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function invalidTokenResponse() {
  return NextResponse.json(
    { error: "This status link is invalid or unavailable." },
    { status: 404, headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}

export async function GET(request: Request) {
  const authorization = request.headers.get("authorization") ?? "";
  const bearerMatch = authorization.match(/^Bearer\s+(\S+)$/i);
  const token = bearerMatch?.[1];
  if (!token || !TOKEN_PATTERN.test(token)) return invalidTokenResponse();

  try {
    const supabase = createServerAdminClient();
    const { data: report, error: reportError } = await supabase
      .from("reports")
      .select(
        "id, title, description, category, status, district_id, district_number, lat, lng, created_at, updated_at, reporter_email_verified_at, resident_approved_at, photo_path",
      )
      .eq("status_token_hash", hashToken(token))
      .maybeSingle();

    if (reportError) throw reportError;
    if (!report || !report.reporter_email_verified_at) {
      return invalidTokenResponse();
    }

    const [
      { data: events, error: eventsError },
      { data: district, error: districtError },
      { count: assignedPartnerCount, error: partnerError },
    ] = await Promise.all([
      supabase
        .from("report_status_events")
        .select("id, status, note, created_at")
        .eq("report_id", report.id)
        .order("created_at", { ascending: true }),
      supabase
        .from("districts")
        .select("id")
        .eq("id", report.district_id)
        .eq("pilot_active", true)
        .maybeSingle(),
      supabase
        .from("profiles")
        .select("id", { count: "exact", head: true })
        .eq("district_id", report.district_id)
        .eq("role", "representative"),
    ]);

    if (eventsError || districtError || partnerError) {
      throw eventsError ?? districtError ?? partnerError;
    }

    const pilotAvailable = Boolean(district && assignedPartnerCount);

    let photoUrl: string | null = null;
    if (report.photo_path) {
      const { data, error } = await supabase.storage
        .from("report-media")
        .createSignedUrl(report.photo_path, 300);
      if (error || !data?.signedUrl) {
        throw error ?? new Error("Could not sign report photo.");
      }
      photoUrl = data.signedUrl;
    }

    return NextResponse.json(
      {
        report: {
          id: report.id,
          title: report.title,
          description: report.description,
          category: report.category,
          status: report.status,
          district_number: report.district_number,
          lat: report.lat,
          lng: report.lng,
          created_at: report.created_at,
          updated_at: report.updated_at,
        },
        events: events ?? [],
        needsApproval:
          report.status === "Pending Resident Approval" && pilotAvailable,
        approvalUnavailable:
          report.status === "Pending Resident Approval" && !pilotAvailable,
        photoUrl,
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  } catch (error: unknown) {
    console.error(
      "Report status lookup failed:",
      error instanceof Error ? error.message : error,
    );
    return NextResponse.json(
      { error: "Unable to load report status right now." },
      { status: 503, headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  }
}

export async function POST(request: Request) {
  const bodyResult = await readBoundedJson(request, 1024);
  if (!bodyResult.ok) {
    return NextResponse.json(
      { error: bodyResult.error },
      { status: bodyResult.status },
    );
  }
  const body = bodyResult.value;

  const token =
    typeof body === "object" &&
    body !== null &&
    "token" in body &&
    typeof body.token === "string"
      ? body.token
      : null;

  if (!token || !TOKEN_PATTERN.test(token)) return invalidTokenResponse();

  try {
    const supabase = createServerAdminClient();
    const tokenHash = hashToken(token);
    const { data, error } = await supabase.rpc("approve_report", {
      p_status_token_hash: tokenHash,
      p_approved_at: new Date().toISOString(),
    });

    if (error) throw error;
    if (!data?.length) {
      const { data: report, error: reportError } = await supabase
        .from("reports")
        .select("status, reporter_email_verified_at")
        .eq("status_token_hash", tokenHash)
        .maybeSingle();

      if (reportError) throw reportError;
      if (
        report?.reporter_email_verified_at &&
        report.status === "Pending Resident Approval"
      ) {
        return NextResponse.json(
          {
            error:
              "Your report is saved, but this district is not currently accepting pilot submissions.",
          },
          { status: 409, headers: { "Cache-Control": "no-store, max-age=0" } },
        );
      }

      return invalidTokenResponse();
    }

    return NextResponse.json(
      { ok: true, status: data[0].report_status },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  } catch (error: unknown) {
    console.error(
      "Report approval failed:",
      error instanceof Error ? error.message : error,
    );
    return NextResponse.json(
      { error: "Unable to approve this report right now." },
      { status: 503, headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  }
}
