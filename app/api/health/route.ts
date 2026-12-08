
import { NextResponse } from "next/server";
import { createServerAdminClient } from "@/src/lib/serverSupabase";
import { getAppUrl } from "@/src/lib/reportSecurity";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const startedAt = Date.now();
  let databaseReady = false;

  try {
    const hmacSecret = process.env.RATE_LIMIT_HMAC_SECRET;
    const hasReportConfiguration =
      typeof hmacSecret === "string" &&
      hmacSecret.length >= 32 &&
      Boolean(process.env.TURNSTILE_SECRET_KEY) &&
      Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY) &&
      Boolean(process.env.RESEND_API_KEY) &&
      Boolean(process.env.EMAIL_FROM);

    try {
      getAppUrl();
    } catch (error: unknown) {
      console.error(
        "Report workflow URL configuration is invalid:",
        error instanceof Error ? error.message : error,
      );
      return NextResponse.json(
        {
          status: "degraded",
          database: "unknown",
          report_workflow: "configuration_error",
          latency_ms: Date.now() - startedAt,
          timestamp: new Date().toISOString(),
        },
        {
          status: 503,
          headers: { "Cache-Control": "no-store, max-age=0" },
        },
      );
    }

    if (!hasReportConfiguration) {
      console.error("Report workflow environment configuration is incomplete.");
      return NextResponse.json(
        {
          status: "degraded",
          database: "unknown",
          report_workflow: "configuration_error",
          latency_ms: Date.now() - startedAt,
          timestamp: new Date().toISOString(),
        },
        {
          status: 503,
          headers: { "Cache-Control": "no-store, max-age=0" },
        },
      );
    }

    const supabase = createServerAdminClient();
    const { error: reportError } = await supabase
      .from("reports")
      .select("id", { count: "exact", head: true });

    if (reportError) {
      console.error("Health check report query failed:", reportError.message);
      throw reportError;
    }
    databaseReady = true;

    const workflow = await supabase.rpc("report_workflow_ready");

    if (workflow.error) {
      console.error(
        "Health check report readiness query failed:",
        workflow.error.message,
      );
      throw workflow.error;
    }

    if (workflow.data !== true) {
      return NextResponse.json(
        {
          status: "degraded",
          database: "ok",
          report_workflow: "not_ready",
          latency_ms: Date.now() - startedAt,
          timestamp: new Date().toISOString(),
        },
        {
          status: 503,
          headers: { "Cache-Control": "no-store, max-age=0" },
        },
      );
    }

    return NextResponse.json(
      {
        status: "ok",
        database: "ok",
        report_workflow: "ok",
        latency_ms: Date.now() - startedAt,
        timestamp: new Date().toISOString(),
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      },
    );
  } catch (error: unknown) {
    console.error(
      "Health check failed:",
      error instanceof Error ? error.message : error,
    );

    return NextResponse.json(
      {
        status: "degraded",
        database: databaseReady ? "ok" : "error",
        report_workflow: "error",
        latency_ms: Date.now() - startedAt,
        timestamp: new Date().toISOString(),
      },
      {
        status: 503,
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      },
    );
  }
}
