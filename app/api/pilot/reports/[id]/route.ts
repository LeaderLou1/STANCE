import { NextResponse } from "next/server";
import { authenticatePilotPartner } from "@/src/lib/pilotAuth";
import { readBoundedJson } from "@/src/lib/requestBody";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const { id } = await context.params;
    if (!UUID_PATTERN.test(id)) {
      return NextResponse.json({ error: "Invalid report ID." }, { status: 400 });
    }

    const auth = await authenticatePilotPartner(request);
    if (!auth.ok) {
      return NextResponse.json(
        { error: auth.error },
        { status: auth.status, headers: { "Cache-Control": "no-store, max-age=0" } },
      );
    }

    const bodyResult = await readBoundedJson(request, 2048);
    if (!bodyResult.ok) {
      return NextResponse.json(
        { error: bodyResult.error },
        { status: bodyResult.status },
      );
    }
    const body = bodyResult.value;

    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      return NextResponse.json({ error: "A valid JSON body is required." }, { status: 400 });
    }

    const status = "status" in body ? body.status : null;
    const rawNote = "note" in body ? body.note : null;
    if (
      (status !== "In Progress" && status !== "Resolved") ||
      (rawNote !== null && typeof rawNote !== "string")
    ) {
      return NextResponse.json({ error: "Invalid report update." }, { status: 400 });
    }

    const note = typeof rawNote === "string" ? rawNote.trim() : null;
    if (note && note.length > 500) {
      return NextResponse.json(
        { error: "Notes cannot exceed 500 characters." },
        { status: 400 },
      );
    }

    const { data, error } = await auth.supabase.rpc(
      "update_pilot_report_status",
      {
        p_report_id: id,
        p_actor_profile_id: auth.userId,
        p_status: status,
        p_note: note,
      },
    );

    if (error) {
      if (
        error.message.includes("authorization") ||
        error.message.includes("assigned pilot district") ||
        error.message.includes("active pilot")
      ) {
        return NextResponse.json({ error: "You cannot update this report." }, { status: 403 });
      }
      if (error.message.includes("Invalid report status transition") || error.message.includes("not found")) {
        return NextResponse.json({ error: "This report can no longer be updated to that status." }, { status: 409 });
      }
      throw error;
    }

    if (!data?.length) {
      return NextResponse.json({ error: "Unable to update this report." }, { status: 409 });
    }

    return NextResponse.json(
      { ok: true, status: data[0].report_status },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  } catch (error: unknown) {
    console.error(
      "Pilot report update failed:",
      error instanceof Error ? error.message : error,
    );
    return NextResponse.json(
      { error: "Unable to update this report right now." },
      { status: 503, headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  }
}
