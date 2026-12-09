"use client";

import Image from "next/image";
import React, { useCallback, useEffect, useState } from "react";

interface ReportEvent {
  id: string;
  status: string;
  note: string | null;
  created_at: string;
}

interface ReportDetails {
  id: string;
  title: string;
  description: string;
  category: string;
  status: string;
  routing_status?: string | null;
  created_at: string;
  updated_at: string;
  district_number: number;
  lat: number;
  lng: number;
}

interface StatusPayload {
  report: ReportDetails;
  events: ReportEvent[];
  needsApproval: boolean;
  approvalUnavailable: boolean;
  pilotActive?: boolean;
  hasPartner?: boolean;
  photoUrl: string | null;
}

interface CivicProgressTrackerProps {
  statusToken: string;
}

export function CivicProgressTracker({
  statusToken,
}: CivicProgressTrackerProps) {
  const [data, setData] = useState<StatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const response = await fetch("/api/reports/status", {
        headers: { Authorization: `Bearer ${statusToken}` },
        cache: "no-store",
      });
      const result = (await response.json()) as
        | StatusPayload
        | { error?: string };

      if (!response.ok || !("report" in result)) {
        throw new Error(
          "error" in result
            ? result.error ?? "Unable to load report status."
            : "Unable to load report status.",
        );
      }

      setData(result);
      setError(null);
    } catch (statusError) {
      setError(
        statusError instanceof Error
          ? statusError.message
          : "Unable to load report status.",
      );
    } finally {
      setLoading(false);
    }
  }, [statusToken]);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => void loadStatus(), 0);
    const intervalId = window.setInterval(() => void loadStatus(), 30_000);
    return () => {
      window.clearTimeout(timeoutId);
      window.clearInterval(intervalId);
    };
  }, [loadStatus]);

  const approveReport = async () => {
    setApproving(true);
    setError(null);
    try {
      const response = await fetch("/api/reports/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: statusToken }),
        cache: "no-store",
      });
      const result = (await response.json()) as {
        error?: string;
        ok?: boolean;
      };
      if (!response.ok || !result.ok) {
        throw new Error(result.error ?? "Unable to approve your report.");
      }
      await loadStatus();
    } catch (approvalError) {
      setError(
        approvalError instanceof Error
          ? approvalError.message
          : "Unable to approve your report.",
      );
    } finally {
      setApproving(false);
    }
  };

  if (loading) {
    return (
      <div role="status" className="animate-pulse p-6 text-sm text-neutral-500">
        Loading report status...
      </div>
    );
  }

  if (!data) {
    return (
      <div
        role="alert"
        className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
      >
        {error ?? "Report could not be found."}
      </div>
    );
  }

  const { report, events, needsApproval, pilotActive, photoUrl } = data;
  const isQueuedForOutreach =
    report.routing_status === "queued_for_outreach" ||
    report.status === "Logged for District Outreach";

  return (
    <section className="space-y-5 rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-neutral-100 pb-4">
        <div>
          <h1 className="text-lg font-extrabold text-neutral-900">
            {report.title}
          </h1>
          <p className="mt-1 text-xs text-neutral-500">
            District {report.district_number} · Created{" "}
            {new Date(report.created_at).toLocaleDateString()}
          </p>
        </div>
        <span className="rounded-full bg-neutral-900 px-3 py-1 text-xs font-bold text-white">
          {report.status}
        </span>
      </div>

      {needsApproval && (
        <div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4">
          <div>
            <h2 className="text-sm font-extrabold text-amber-950">
              Review and approve your report
            </h2>
            <p className="mt-1 text-sm leading-6 text-amber-900">
              {pilotActive
                ? "Review the details below. Approving makes your report available to the assigned partner or verified contact in this district. Your email is not shared."
                : "Review the details below. This district does not have an active STANCE partner yet—approving logs your report in our citywide district demand queue for future outreach while keeping your email private."}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void approveReport()}
            disabled={approving}
            className="min-h-11 rounded-lg bg-neutral-900 px-4 py-2 text-sm font-bold text-white hover:bg-neutral-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {approving
              ? "Approving..."
              : pilotActive
                ? "Approve and route report"
                : "Approve and log report"}
          </button>
        </div>
      )}

      {!needsApproval && isQueuedForOutreach && (
        <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4">
          <h2 className="text-sm font-extrabold text-neutral-900">
            Stored in District {report.district_number} demand queue
          </h2>
          <p className="mt-1 text-sm leading-6 text-neutral-700">
            Your email is verified and your report is saved for District{" "}
            {report.district_number} outreach and reporting. No outbound email
            was sent because this district does not yet have a verified partner
            or contact configured.
          </p>
        </div>
      )}

      <div className="space-y-3">
        <h2 className="text-sm font-bold text-neutral-800">Report details</h2>
        <p className="whitespace-pre-wrap text-sm leading-6 text-neutral-600">
          {report.description}
        </p>
        <p className="text-xs text-neutral-500">Category: {report.category}</p>
        <p className="text-xs text-neutral-500">
          Location pin: {report.lat.toFixed(5)}, {report.lng.toFixed(5)}
        </p>
        {photoUrl && (
          <Image
            src={photoUrl}
            alt={`Photo attached to ${report.title}`}
            width={1200}
            height={800}
            unoptimized
            className="max-h-80 w-full rounded-xl border border-neutral-200 object-contain"
          />
        )}
      </div>

      <div className="space-y-3">
        <h2 className="text-sm font-bold text-neutral-800">Status history</h2>
        {events.length === 0 ? (
          <p className="text-sm text-neutral-500">
            No status updates are available yet.
          </p>
        ) : (
          <ol className="space-y-3">
            {events.map((event) => (
              <li
                key={event.id}
                className="rounded-xl border border-neutral-100 bg-neutral-50 p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-neutral-900">
                    {event.status}
                  </span>
                  <time
                    dateTime={event.created_at}
                    className="text-[11px] text-neutral-500"
                  >
                    {new Date(event.created_at).toLocaleString()}
                  </time>
                </div>
                {event.note && (
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-5 text-neutral-700">
                    {event.note}
                  </p>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-lg bg-red-50 p-3 text-sm text-red-800"
        >
          {error}
        </p>
      )}
    </section>
  );
}