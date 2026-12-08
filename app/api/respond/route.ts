import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

function unavailable() {
  return NextResponse.json(
    { error: "Official response links are not enabled for this pilot." },
    { status: 410, headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}

export async function GET() {
  return unavailable();
}

export async function POST() {
  return unavailable();
}
