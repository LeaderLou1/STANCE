# STANCE

STANCE turns local civic complaints into structured reports for a controlled New York City pilot.

## Current report workflow

1. A resident submits a report with a location, contact email, and optional photo.
2. The report is stored in Supabase `public.reports`; photos are stored in the private `report-media` bucket.
3. The resident verifies their email, reviews the status page, and explicitly approves the report.
4. Only approved reports in active pilot districts appear in the assigned representative's `/pilot` dashboard.
5. Pilot partners can move reports from `Submitted` to `In Progress` to `Resolved`. These updates appear on the resident's status page.

STANCE does not email reports to government officials. The email provider is used only for resident verification. Delivery emails, official response links, and broader official routing are not implemented.

## Local setup

```bash
npm install
cp .env.example .env.local
npm run dev
```

Configure the variables listed in `.env.example`. `SUPABASE_SERVICE_ROLE_KEY`, `RATE_LIMIT_HMAC_SECRET`, Turnstile's secret key, and the Resend API key must remain server-side. `APP_URL` must be the exact HTTPS origin used by the deployment (HTTP is allowed only for localhost).

## Supabase setup

Apply migrations in filename order to a staging project first. The report workflow migration is `supabase/migrations/20261208000100_report_workflow.sql`; it creates the report, upload, and status-event tables, private photo bucket, rate-limit and workflow RPCs, and representative pilot controls. Do not treat a successful local build or `/api/health` response as proof that a production migration has been applied.

Seed and verify the NYC districts and representatives:

```bash
npm run seed:districts
npm run seed:representatives
```

Before accepting reports, an administrator must activate the intended district(s) with `districts.pilot_active` and assign at least one authenticated profile the `representative` role and matching `profiles.district_id`. The submission API rejects reports outside active districts or districts without an assigned representative. The health endpoint reports the report workflow as unavailable until its schema, RPCs, private bucket, environment configuration, and pilot assignment are ready.

For a controlled setup, run the following in the Supabase SQL Editor after replacing the district name and authenticated user's UUID:

```sql
update public.districts
   set pilot_active = true
 where jurisdiction = 'New York City'
   and name = 'Council District 1';

update public.profiles
   set role = 'representative',
       district_id = (
         select id
           from public.districts
          where jurisdiction = 'New York City'
            and name = 'Council District 1'
       )
 where id = 'AUTH_USER_UUID';
```

Test email verification, private photo upload, resident approval, representative authorization, status transitions, and cleanup in staging before production deployment. Pilot dashboard access is enforced server-side and limited to an assigned representative's active district or an admin.

## Privacy and pilot launch

The report stores the resident's email and precise location. Before broadening the pilot, publish an approved privacy notice that specifies data use, retention, deletion requests, and a real contact method. Do not infer or invent those commitments from this codebase.

Review [the controlled pilot plan](docs/PILOT_PLAN.md) before enabling a district.

## Validation

```bash
npx tsc --noEmit
npm run lint
npm test
npm run build -- --webpack
```

Database migrations, grants, storage rules, and RPC behavior still need validation against a staging Supabase project.
