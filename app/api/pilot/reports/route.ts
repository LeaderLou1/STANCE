import { NextResponse } from "next/server";
import { authenticatePilotPartner } from "@/src/lib/pilotAuth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const auth = await authenticatePilotPartner(request);
    if (!auth.ok) {
      return NextResponse.json(
        { error: auth.error },
        { status: auth.status, headers: { "Cache-Control": "no-store, max-age=0" } },
      );
    }

    const { data: districts, error: districtError } = await auth.supabase
      .from("districts")
      .select("id, name")
      .eq("pilot_active", true);

    if (districtError) throw districtError;

    const allowedDistricts =
      auth.profile.role === "admin"
        ? districts ?? []
        : (districts ?? []).filter(
            (district) => district.id === auth.profile.district_id,
          );
    const districtNames = new Map(
      allowedDistricts.map((district) => [district.id, district.name]),
    );
    const districtIds = allowedDistricts.map((district) => district.id);

    if (!districtIds.length) {
      return NextResponse.json(
        { reports: [], districtNames: {} },
        { headers: { "Cache-Control": "no-store, max-age=0" } },
      );
    }

    const { data: reports, error: reportsError } = await auth.supabase
      .from("reports")
      .select(
        "id, title, description, category, status, district_id, district_number, lat, lng, photo_path, created_at, updated_at",
      )
      .in("district_id", districtIds)
      .not("resident_approved_at", "is", null)
      .order("created_at", { ascending: false });

    if (reportsError) throw reportsError;

    const signedReports = await Promise.all(
      (reports ?? []).map(async (report) => {
        let photoUrl: string | null = null;
        if (report.photo_path) {
          const { data, error } = await auth.supabase.storage
            .from("report-media")
            .createSignedUrl(report.photo_path, 300);
          if (error || !data?.signedUrl) {
            throw error ?? new Error("Could not sign a pilot report photo.");
          }
          photoUrl = data.signedUrl;
        }

        return {
          id: report.id,
          title: report.title,
          description: report.description,
          category: report.category,
          status: report.status,
          district_id: report.district_id,
          district_number: report.district_number,
          district_name: districtNames.get(report.district_id) ?? "",
          lat: report.lat,
          lng: report.lng,
          created_at: report.created_at,
          updated_at: report.updated_at,
          photo_url: photoUrl,
        };
      }),
    );

    return NextResponse.json(
      { reports: signedReports },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  } catch (error: unknown) {
    console.error(
      "Pilot report queue failed:",
      error instanceof Error ? error.message : error,
    );
    return NextResponse.json(
      { error: "Unable to load pilot reports right now." },
      { status: 503, headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  }
}
