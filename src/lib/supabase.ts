import { createClient } from "@supabase/supabase-js";
import { CivicIssue } from "@/src/types";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error("Missing Supabase environment variables in .env.local");
}

// Enabled experimental passkey support here:
export const supabase = createClient(supabaseUrl, supabaseAnonKey);

/**
 * 1. FETCH ALL CIVIC ISSUES
 * Grabs the latest community posts, including basic reporter details
 */
export async function getIssues() {
  const { data, error } = await supabase
    .from("issues")
    .select("*, reporter:profiles!reporter_id(full_name)")
    .order("created_at", { ascending: false });

  if (error) throw error;
  return data as (CivicIssue & { reporter: { full_name: string } })[];
}

export async function fetchRecent311Data(zipCode: string) {
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
  const isoDate = thirtyDaysAgo.toISOString();

  const baseUrl = "https://data.cityofnewyork.us/resource/erm2-nwe9.json";
  const queryParams = new URLSearchParams({
    $where: `incident_zip = '${zipCode}' AND created_date >= '${isoDate}'`,
    $limit: "50",
    $order: "created_date DESC"
  });

  const response = await fetch(`${baseUrl}?${queryParams.toString()}`, {
    headers: {
      // App token goes here to prevent rate limiting
      "X-App-Token": process.env.NEXT_PUBLIC_NYC_APP_TOKEN || ""
    }
  });

  const data = await response.json();
  return data;
}