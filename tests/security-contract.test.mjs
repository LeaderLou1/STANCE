import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

test("security migrations define ownership and moderation controls", () => {
  const sql = read("supabase/migrations/20260822_authorization_moderation.sql");
  assert.match(sql, /enable row level security/);
  assert.match(sql, /moderation_status/);
  assert.match(sql, /audit_logs/);
  assert.match(sql, /reporter_id = auth\.uid\(\)/);
  assert.match(sql, /vote_for_issue/);
  assert.match(sql, /vote_for_comment/);
  assert.match(read("supabase/migrations/20260823_auth_profiles.sql"), /handle_new_user/);
  assert.match(read("supabase/migrations/20260823_auth_profiles.sql"), /'resident'/);
  assert.match(read("supabase/migrations/20260824_district_relationships.sql"), /resolve_district_for_zip/);
  assert.match(read("supabase/migrations/20260824_district_relationships.sql"), /district_zip_codes/);
  assert.match(read("supabase/migrations/20260824_district_relationships.sql"), /assign_representative_to_district/);
  assert.match(read("supabase/migrations/20260824_district_relationships.sql"), /p\.role = 'representative'/);
  const districtSignup = read("supabase/migrations/20261118000200_profile_council_district.sql");
  assert.match(districtSignup, /council_district/);
  assert.match(districtSignup, /district_id/);
  assert.match(districtSignup, /ZIPs can span multiple districts/);
  assert.match(read("supabase/migrations/20260825_district_geometry.sql"), /postgis/);
  assert.match(read("scripts/seed-districts.ts"), /properties\.coundist/);
  const repairSql = read("supabase/migrations/20261114000100_fix_production_contracts.sql");
  assert.match(repairSql, /find_similar_issues_v2/);
  assert.match(repairSql, /resolve_district_for_point/);
  assert.match(repairSql, /upsert_district_boundary/);
  assert.match(repairSql, /active_media_paths/);
  assert.match(repairSql, /actor_role is null or actor_role not in/);
  assert.match(repairSql, /p\.district_id = issues\.district_id/);
});

test("mutations have server boundaries", () => {
  assert.match(read("src/lib/serverSupabase.ts"), /SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(read("app/api/issues/[id]/route.ts"), /export async function PATCH/);
  assert.match(read("app/api/issues/[id]/route.ts"), /export async function DELETE/);
  assert.match(read("app/api/comments/route.ts"), /reporter_id/);
  assert.match(read("app/api/issues/[id]/vote/route.ts"), /vote_for_issue/);
  assert.match(read("app/api/moderation/issues/[id]/route.ts"), /moderate_issue/);
  assert.match(read("app/api/issues/[id]/vote/route.ts"), /createServerUserClient/);
  assert.match(read("app/api/moderation/issues/[id]/route.ts"), /createServerUserClient/);
  assert.match(read("app/api/health/route.ts"), /latency_ms/);
  const authPage = read("app/auth/page.tsx");
  assert.match(authPage, /supabase\.auth\.signUp/);
  assert.match(authPage, /supabase\.auth\.signInWithPassword/);
  assert.match(authPage, /email: normalizedEmail/);
  assert.match(authPage, /setErrorMessage/);
  assert.match(read("app/api/councilmembers/route.ts"), /officialDirectoryUrl/);
});

test("comment moderation and private media are hardened", () => {
  const sql = read("supabase/migrations/20261118000100_harden_comment_moderation.sql");
  assert.match(sql, /moderation_status = 'Pending Review'/);
  assert.match(sql, /media_url like/);
  assert.match(sql, /c\.moderation_status = 'Approved'/);
  assert.match(sql, /i\.moderation_status = 'Approved'/);
  assert.match(read("src/components/DiscussionBoard.tsx"), /createSignedUrl/);
  assert.doesNotMatch(read("src/components/DiscussionBoard.tsx"), /getPublicUrl/);
});

test("app audit fixes are represented in source", () => {
  assert.match(read("next.config.ts"), /\/storage\/v1\/object\/sign\/\*\*/);
  const reportModal = read("src/components/ReportModal.tsx");
  assert.match(reportModal, /event\.key === "Escape"/);
  assert.match(reportModal, /aria-label="Close report form"/);
  assert.match(reportModal, /locationError/);
  assert.match(reportModal, /Boolean\(captchaToken\)/);
  const homePage = read("app/page.tsx");
  assert.doesNotMatch(homePage, /confirm\(|prompt\(/);
  assert.match(homePage, /fetch\("\/api\/reports"/);
  assert.match(homePage, /captchaToken,/);
  assert.match(read("src/components/AuthPanel.tsx"), /Auth user change callback failed/);
});

test("report address selection resolves its council district", () => {
  const homePage = read("app/page.tsx");
  assert.match(homePage, /const handleSelectSuggestion =/);
  assert.match(homePage, /setSelectedLocation\(\[suggestion\.lat, suggestion\.lon\]\)/);
  assert.match(homePage, /resolveDistrictForPoint\(suggestion\.lat, suggestion\.lon\)/);
  assert.match(homePage, /resolveDistrictForPoint\(latitude, longitude\)/);
  assert.match(homePage, /DISTRICT_UNRESOLVED/);
  assert.match(read("src/components/ReportModal.tsx"), /locationError/);
});

test("guest reports verify and track status through hashed bearer tokens", () => {
  const migration = read("supabase/migrations/20261208000100_report_workflow.sql");
  assert.match(migration, /create table if not exists public\.reports/);
  assert.match(migration, /create table if not exists public\.report_status_events/);
  assert.match(migration, /id = 'report-media'[\s\S]*?public = false/);
  assert.match(migration, /create or replace function public\.verify_report_email/);
  assert.match(migration, /create or replace function public\.approve_report/);
  assert.match(migration, /create or replace function public\.report_workflow_ready/);
  assert.match(migration, /district\.pilot_active/);
  assert.match(migration, /profile\.role = 'representative'/);
  const reportApi = read("app/api/reports/route.ts");
  assert.match(reportApi, /\.select\("id, name, jurisdiction"\)/);
  assert.match(reportApi, /districtId\?: unknown/);
  assert.match(reportApi, /districtId !== submittedDistrictId/);
  assert.match(reportApi, /\.select\("pilot_active"\)/);
  assert.match(read("app/api/reports/route.ts"), /Report submissions are not available in this district yet/);
  assert.match(read("app/page.tsx"), /districtId: selectedDistrictId/);

  const verifyApi = read("app/api/reports/verify/route.ts");
  assert.match(verifyApi, /createHash\("sha256"\)/);
  assert.match(verifyApi, /\.rpc\(\s*"verify_report_email"/);
  assert.doesNotMatch(verifyApi, /\.from\("reports"\)\s*\.update/);

  const statusApi = read("app/api/reports/status/route.ts");
  assert.match(statusApi, /status_token_hash/);
  assert.match(statusApi, /reporter_email_verified_at/);
  assert.match(statusApi, /approve_report/);
  assert.doesNotMatch(statusApi, /\.eq\("status_token"/);
  assert.match(read("app/reports/verify/page.tsx"), /VerificationClient/);
});

test("pilot report access is authenticated and district-scoped", () => {
  const auth = read("src/lib/pilotAuth.ts");
  assert.match(auth, /auth\.getUser\(token\)/);
  assert.match(auth, /representative.*admin/);

  const queue = read("app/api/pilot/reports/route.ts");
  assert.match(queue, /authenticatePilotPartner/);
  assert.match(queue, /\.eq\("pilot_active", true\)/);
  assert.match(queue, /\.in\("district_id", districtIds\)/);
  assert.match(queue, /\.not\("resident_approved_at", "is", null\)/);

  const update = read("app/api/pilot/reports/[id]/route.ts");
  assert.match(update, /update_pilot_report_status/);
  assert.match(update, /p_actor_profile_id: auth\.userId/);
});

test("health and cleanup checks cover report workflow dependencies", () => {
  const health = read("app/api/health/route.ts");
  assert.match(health, /report_workflow_ready/);
  assert.match(health, /TURNSTILE_SECRET_KEY/);
  assert.match(health, /RESEND_API_KEY/);

  const cleanup = read("app/api/maintenance/media-cleanup/route.ts");
  assert.match(cleanup, /active_report_media_paths/);
  assert.match(cleanup, /"report-media"/);
  assert.match(cleanup, /report_uploads/);

  assert.match(read("app/api/respond/route.ts"), /status: 410/);
});

test("council-member endpoint validates districts and returns current officials", () => {
  const councilmembersApi = read("app/api/councilmembers/route.ts");
  assert.match(councilmembersApi, /District must be an integer from 1 to 51/);
  assert.match(councilmembersApi, /member\.term_start\.slice\(0, 10\) <= today/);
  assert.match(councilmembersApi, /member\.term_end\.slice\(0, 10\) >= today/);
  assert.match(councilmembersApi, /officialDirectoryUrl/);
  const officialCard = read("src/components/DistrictOfficialCard.tsx");
  assert.match(officialCard, /official\.officialDirectoryUrl/);
  assert.match(officialCard, /url\.protocol !== "https:"/);
  assert.match(officialCard, /url\.hostname !== "council\.nyc\.gov"/);
});

test("production documentation does not use starter content", () => {
  const readme = read("README.md");
  assert.match(readme, /STANCE/);
  assert.doesNotMatch(readme, /Create Next App/);
  assert.match(read("docs/PILOT_PLAN.md"), /Controlled Pilot Plan/);
});
