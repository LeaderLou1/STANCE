import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { readBoundedJson } from "@/src/lib/requestBody";
import { createServerAdminClient } from "@/src/lib/serverSupabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TOKEN_PATTERN = /^[0-9a-f]{64}$/;
const SIGNED_PHOTO_TTL_SECONDS = 300;
const NO_STORE_HEADERS = { "Cache-Control": "no-store, max-age=0" } as const;

type RoutingStatus =
  | "pending_approval"
  | "queued_for_outreach"
  | "assigned_to_pilot"
  | "dispatched";

type DistrictRoutingInfo = {
  id: string;
  name?: string | null;
  pilot_active: boolean | null;
  verified_contact_email: string | null;
};

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function invalidTokenResponse() {
  return NextResponse.json(
    { error: "This status link is invalid or unavailable." },
    { status: 404, headers: NO_STORE_HEADERS },
  );
}

function resolveRoutingStatus(params: {
  hasVerifiedContact: boolean;
  pilotActive: boolean;
  hasPartner: boolean;
}): RoutingStatus {
  if (params.hasVerifiedContact) {
    return "dispatched";
  }
  if (params.pilotActive || params.hasPartner) {
    return "assigned_to_pilot";
  }
  return "queued_for_outreach";
}

function getApprovalCopy(routingStatus: RoutingStatus): {
  status: string;
  note: string;
} {
  switch (routingStatus) {
    case "dispatched":
      return {
        status: "Approved for Review",
        note: "Approved by resident and dispatched to verified district contact.",
      };
    case "assigned_to_pilot":
      return {
        status: "Approved for Review",
        note: "Approved by resident and assigned to active district partner queue.",
      };
    case "queued_for_outreach":
    case "pending_approval":
      return {
        status: "Logged for District Outreach",
        note: "Approved by resident and stored in district demand queue for future outreach.",
      };
  }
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
        "id, title, description, category, status, routing_status, district_id, district_number, lat, lng, created_at, updated_at, reporter_email_verified_at, resident_approved_at, photo_path",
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
      report.district_id
        ? supabase
            .from("districts")
            .select("id, name, pilot_active, verified_contact_email")
            .eq("id", report.district_id)
            .maybeSingle<DistrictRoutingInfo>()
        : Promise.resolve({ data: null, error: null }),
      report.district_id
        ? supabase
            .from("profiles")
            .select("id", { count: "exact", head: true })
            .eq("district_id", report.district_id)
            .eq("role", "representative")
        : Promise.resolve({ count: 0, error: null }),
    ]);

    if (eventsError || districtError || partnerError) {
      throw eventsError ?? districtError ?? partnerError;
    }

    const pilotActive = Boolean(district?.pilot_active);
    const hasPartner = Boolean(assignedPartnerCount && assignedPartnerCount > 0);
    const hasVerifiedContact = Boolean(
      district?.verified_contact_email && district.verified_contact_email.trim().length > 0,
    );

    let photoUrl: string | null = null;
    if (report.photo_path) {
      const { data, error } = await supabase.storage
        .from("report-media")
        .createSignedUrl(report.photo_path, SIGNED_PHOTO_TTL_SECONDS);
      if (error || !data?.signedUrl) {
        throw error ?? new Error("Could not sign report photo.");
      }
      photoUrl = data.signedUrl;
    }

    const canApprove =
      report.status === "Pending Resident Approval" && !report.resident_approved_at;

    return NextResponse.json(
      {
        report: {
          id: report.id,
          title: report.title,
          description: report.description,
          category: report.category,
          status: report.status,
          routing_status: report.routing_status,
          district_number: report.district_number,
          lat: report.lat,
          lng: report.lng,
          created_at: report.created_at,
          updated_at: report.updated_at,
        },
        events: events ?? [],
        needsApproval: canApprove,
        approvalUnavailable: false,
        pilotActive,
        hasPartner,
        hasVerifiedContact,
        photoUrl,
      },
      { headers: NO_STORE_HEADERS },
    );
  } catch (error: unknown) {
    console.error(
      "Report status lookup failed:",
      error instanceof Error ? error.message : error,
    );
    return NextResponse.json(
      { error: "Unable to load report status right now." },
      { status: 503, headers: NO_STORE_HEADERS },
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

    const { data: report, error: reportError } = await supabase
      .from("reports")
      .select(
        "id, status, routing_status, district_id, reporter_email_verified_at, resident_approved_at",
      )
      .eq("status_token_hash", tokenHash)
      .maybeSingle();

    if (reportError) throw reportError;
    if (!report || !report.reporter_email_verified_at) {
      return invalidTokenResponse();
    }

    if (report.resident_approved_at) {
      return NextResponse.json(
        {
          ok: true,
          status: report.status,
          routingStatus: report.routing_status,
        },
        { headers: NO_STORE_HEADERS },
      );
    }

    if (report.status !== "Pending Resident Approval") {
      return NextResponse.json(
        { error: "This report cannot be approved in its current state." },
        { status: 409, headers: NO_STORE_HEADERS },
      );
    }

    const [{ data: district, error: districtError }, { count: partnerCount, error: partnerError }] =
      await Promise.all([
        report.district_id
          ? supabase
              .from("districts")
              .select("id, name, pilot_active, verified_contact_email")
              .eq("id", report.district_id)
              .maybeSingle<DistrictRoutingInfo>()
          : Promise.resolve({ data: null, error: null }),
        report.district_id
          ? supabase
              .from("profiles")
              .select("id", { count: "exact", head: true })
              .eq("district_id", report.district_id)
              .eq("role", "representative")
          : Promise.resolve({ count: 0, error: null }),
      ]);

    if (districtError || partnerError) {
      throw districtError ?? partnerError;
    }

    const pilotActive = Boolean(district?.pilot_active);
    const hasPartner = Boolean(partnerCount && partnerCount > 0);
    const hasVerifiedContact = Boolean(
      district?.verified_contact_email && district.verified_contact_email.trim().length > 0,
    );

    const routingStatus = resolveRoutingStatus({
      hasVerifiedContact,
      pilotActive,
      hasPartner,
    });

    const { status: nextStatus, note: eventNote } = getApprovalCopy(routingStatus);
    const approvedAt = new Date().toISOString();

    const { data: updatedReport, error: updateError } = await supabase
      .from("reports")
      .update({
        status: nextStatus,
        routing_status: routingStatus,
        resident_approved_at: approvedAt,
        updated_at: approvedAt,
      })
      .eq("id", report.id)
      .is("resident_approved_at", null)
      .select("id, status, routing_status")
      .maybeSingle();

    if (updateError) throw updateError;
    if (!updatedReport) {
      return NextResponse.json(
        { error: "Unable to approve this report right now." },
        { status: 409, headers: NO_STORE_HEADERS },
      );
    }

    const { error: eventError } = await supabase
      .from("report_status_events")
      .insert({
        report_id: report.id,
        status: nextStatus,
        note: eventNote,
      });

    if (eventError) throw eventError;

    return NextResponse.json(
      {
        ok: true,
        status: updatedReport.status,
        routingStatus: updatedReport.routing_status,
      },
      { headers: NO_STORE_HEADERS },
    );
  } catch (error: unknown) {
    console.error(
      "Report approval failed:",
      error instanceof Error ? error.message : error,
    );
    return NextResponse.json(
      { error: "Unable to approve this report right now." },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }
}