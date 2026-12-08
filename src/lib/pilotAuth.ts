import {
  createServerAdminClient,
  getBearerToken,
} from "@/src/lib/serverSupabase";

interface PilotProfile {
  role: string;
  district_id: string | null;
}

export type PilotAuthResult =
  | {
      ok: true;
      supabase: ReturnType<typeof createServerAdminClient>;
      userId: string;
      profile: PilotProfile;
    }
  | {
      ok: false;
      status: 401 | 403 | 503;
      error: string;
    };

export async function authenticatePilotPartner(
  request: Request,
): Promise<PilotAuthResult> {
  const token = getBearerToken(request);
  if (!token) {
    return { ok: false, status: 401, error: "Authentication required." };
  }

  const supabase = createServerAdminClient();
  const { data: authData, error: authError } =
    await supabase.auth.getUser(token);

  if (authError || !authData.user) {
    return { ok: false, status: 401, error: "Authentication required." };
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("role, district_id")
    .eq("id", authData.user.id)
    .maybeSingle();

  if (profileError) {
    console.error("Pilot profile lookup failed:", profileError.message);
    return {
      ok: false,
      status: 503,
      error: "Unable to verify pilot access right now.",
    };
  }

  if (!profile || !["representative", "admin"].includes(profile.role)) {
    return {
      ok: false,
      status: 403,
      error: "Pilot partner access is required.",
    };
  }

  return {
    ok: true,
    supabase,
    userId: authData.user.id,
    profile,
  };
}
