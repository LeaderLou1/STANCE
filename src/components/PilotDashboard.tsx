"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/src/lib/supabase";

interface PilotReport {
  id: string;
  title: string;
  description: string;
  category: string;
  status: string;
  district_number: number;
  district_name: string;
  lat: number;
  lng: number;
  created_at: string;
  updated_at: string;
  photo_url: string | null;
}

interface PilotReportsResponse {
  reports?: PilotReport[];
  error?: string;
}

export function PilotDashboard() {
  const [reports, setReports] = useState<PilotReport[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [error, setError] = useState("");

  const loadReports = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;

      if (!session) {
        setSignedIn(false);
        setReports([]);
        return;
      }

      setSignedIn(true);
      const response = await fetch("/api/pilot/reports", {
        headers: { Authorization: `Bearer ${session.access_token}` },
        cache: "no-store",
      });
      const result = (await response.json()) as PilotReportsResponse;

      if (!response.ok || !Array.isArray(result.reports)) {
        throw new Error(result.error ?? "Unable to load pilot reports.");
      }

      setReports(result.reports);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Unable to load pilot reports.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => void loadReports(), 0);
    return () => window.clearTimeout(timeoutId);
  }, [loadReports]);

  const updateReport = async (report: PilotReport) => {
    const nextStatus =
      report.status === "Submitted"
        ? "In Progress"
        : report.status === "In Progress"
          ? "Resolved"
          : null;
    if (!nextStatus) return;

    setUpdatingId(report.id);
    setError("");
    try {
      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      if (!session) {
        setSignedIn(false);
        throw new Error("Please sign in to update pilot reports.");
      }

      const response = await fetch(`/api/pilot/reports/${report.id}`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          status: nextStatus,
          note: notes[report.id]?.trim() || null,
        }),
        cache: "no-store",
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(result.error ?? "Unable to update this report.");
      }

      setNotes((current) => ({ ...current, [report.id]: "" }));
      await loadReports();
    } catch (updateError) {
      setError(
        updateError instanceof Error
          ? updateError.message
          : "Unable to update this report.",
      );
    } finally {
      setUpdatingId(null);
    }
  };

  const signOut = async () => {
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) {
      setError(signOutError.message);
      return;
    }
    setSignedIn(false);
    setReports([]);
  };

  return (
    <main className="min-h-screen bg-[#f7f6f1] px-4 py-8 text-neutral-900 sm:px-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <Link href="/" className="text-sm font-black tracking-tight">
              STANCE
            </Link>
            <p className="mt-1 text-xs font-semibold uppercase tracking-widest text-neutral-500">
              Pilot partner dashboard
            </p>
          </div>
          {signedIn ? (
            <button
              type="button"
              onClick={() => void signOut()}
              className="min-h-10 rounded-lg border border-neutral-300 bg-white px-4 text-sm font-bold hover:bg-neutral-50"
            >
              Sign out
            </button>
          ) : (
            <Link
              href="/auth"
              className="inline-flex min-h-10 items-center rounded-lg bg-neutral-900 px-4 text-sm font-bold text-white hover:bg-neutral-700"
            >
              Sign in
            </Link>
          )}
        </header>

        <section className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm sm:p-7">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1 className="text-2xl font-extrabold tracking-tight">
                District reports
              </h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-neutral-600">
                Approved reports are visible only to assigned representatives
                in active pilot districts. Updates appear in the resident&apos;s
                status history; STANCE does not email officials.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadReports()}
              disabled={loading}
              className="min-h-10 rounded-lg border border-neutral-300 px-4 text-sm font-bold hover:bg-neutral-50 disabled:opacity-60"
            >
              {loading ? "Refreshing..." : "Refresh"}
            </button>
          </div>

          {error && (
            <p role="alert" className="mt-5 rounded-lg bg-red-50 p-3 text-sm text-red-800">
              {error}
            </p>
          )}

          {!signedIn && !loading && (
            <div className="mt-6 rounded-xl bg-neutral-50 p-5 text-sm text-neutral-600">
              Sign in with an assigned representative or admin account to
              access the pilot queue.
            </div>
          )}

          {loading && (
            <p role="status" className="mt-6 animate-pulse text-sm text-neutral-500">
              Loading district reports...
            </p>
          )}

          {signedIn && !loading && reports.length === 0 && (
            <p className="mt-6 rounded-xl bg-neutral-50 p-5 text-sm text-neutral-600">
              No approved reports are available for your active pilot district.
            </p>
          )}

          <div className="mt-6 space-y-4">
            {reports.map((report) => {
              const nextStatus =
                report.status === "Submitted"
                  ? "In Progress"
                  : report.status === "In Progress"
                    ? "Resolved"
                    : null;

              return (
                <article
                  key={report.id}
                  className="space-y-4 rounded-xl border border-neutral-200 p-4 sm:p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wide text-neutral-500">
                        District {report.district_number} · {report.category}
                      </p>
                      <h2 className="mt-1 text-lg font-extrabold">
                        {report.title}
                      </h2>
                      <p className="mt-1 text-xs text-neutral-500">
                        {report.district_name} ·{" "}
                        {new Date(report.created_at).toLocaleString()}
                      </p>
                    </div>
                    <span className="rounded-full bg-neutral-900 px-3 py-1 text-xs font-bold text-white">
                      {report.status}
                    </span>
                  </div>

                  <p className="whitespace-pre-wrap text-sm leading-6 text-neutral-700">
                    {report.description}
                  </p>
                  <p className="text-xs text-neutral-500">
                    Location: {report.lat.toFixed(5)}, {report.lng.toFixed(5)}
                  </p>

                  {report.photo_url && (
                    <Image
                      src={report.photo_url}
                      alt={`Photo attached to ${report.title}`}
                      width={1200}
                      height={800}
                      unoptimized
                      className="max-h-80 w-full rounded-lg border border-neutral-200 object-contain"
                    />
                  )}

                  {nextStatus && (
                    <div className="space-y-3 border-t border-neutral-100 pt-4">
                      <label className="block">
                        <span className="mb-1 block text-xs font-bold text-neutral-700">
                          Update note (optional)
                        </span>
                        <textarea
                          value={notes[report.id] ?? ""}
                          maxLength={500}
                          rows={2}
                          onChange={(event) =>
                            setNotes((current) => ({
                              ...current,
                              [report.id]: event.target.value,
                            }))
                          }
                          className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm outline-none focus:border-neutral-700 focus:ring-2 focus:ring-neutral-200"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => void updateReport(report)}
                        disabled={updatingId === report.id}
                        className="min-h-11 rounded-lg bg-[#0d5c3f] px-4 text-sm font-bold text-white hover:bg-[#08452f] disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {updatingId === report.id
                          ? "Saving..."
                          : `Mark ${nextStatus.toLowerCase()}`}
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      </div>
    </main>
  );
}
