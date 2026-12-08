
import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { readBoundedJson } from "@/src/lib/requestBody";
import { createServerAdminClient } from "@/src/lib/serverSupabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TOKEN_PATTERN = /^[0-9a-f]{64}$/;

export async function POST(request: Request) {
  try {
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
      "token" in body
        ? (body as { token?: unknown }).token
        : undefined;

    if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) {
      return NextResponse.json(
        { error: "This verification link is invalid or has expired." },
        { status: 400 }
      );
    }

    const hash = createHash("sha256")
      .update(token)
      .digest("hex");

    const now = new Date().toISOString();

    const { data, error } = await createServerAdminClient().rpc(
      "verify_report_email",
      {
        p_token_hash: hash,
        p_verified_at: now,
      },
    );

    if (error) {
      console.error("Email verification failed:", error.message);

      return NextResponse.json(
        { error: "Unable to verify your email right now." },
        { status: 500 }
      );
    }

    if (!data?.length) {
      return NextResponse.json(
        { error: "This verification link is invalid or has expired." },
        { status: 400 }
      );
    }

    return NextResponse.json({
      ok: true,
      status: data[0].report_status,
    });
  } catch (error: unknown) {
    console.error(
      "Email verification error:",
      error instanceof Error ? error.message : error
    );

    return NextResponse.json(
      { error: "Unable to verify your email right now." },
      { status: 500 }
    );
  }
}
