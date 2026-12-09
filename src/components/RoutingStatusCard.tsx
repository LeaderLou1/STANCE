"use client";

import React from "react";

const SANS = '"Helvetica Neue", "Arial Nova", Arial, sans-serif';

export type RoutingStatus =
  | "pending_approval"
  | "dispatched"
  | "assigned_to_pilot"
  | "queued_for_outreach";

type RoutingCopySpec = {
  badge: string;
  headline: string;
  description: string;
  nextStepNote: string;
  accentClass: string;
  badgeClass: string;
};

const ROUTING_COPY: Record<RoutingStatus, RoutingCopySpec> = {
  pending_approval: {
    badge: "Pending Resident Approval",
    headline: "Your approval is required before this report counts",
    description:
      "Your email is verified, and your report is saved on this status page. Nothing is routed or added to district demand records until you approve it below.",
    nextStepNote:
      "Click Approve report once you confirm the details and location look accurate.",
    accentClass: "border-l-4 border-[#f7b500]",
    badgeClass: "bg-[#f7b500]/20 text-[#1b1f1d] border-[#f7b500]/50",
  },
  dispatched: {
    badge: "Dispatched to Verified Contact",
    headline: "Approved and routed to a verified district contact",
    description:
      "You approved this report, and this Council District has a verified contact email on file for routing.",
    nextStepNote:
      "STANCE tracks local records and partner updates here; for urgent hazards or direct city agency dispatch, also file through NYC 311 or call 911.",
    accentClass: "border-l-4 border-[#0d5c3f]",
    badgeClass: "bg-[#0d5c3f]/10 text-[#0d5c3f] border-[#0d5c3f]/30",
  },
  assigned_to_pilot: {
    badge: "Assigned to District Partner",
    headline: "Approved and queued for an active district partner",
    description:
      "You approved this report in a district with an active pilot or assigned representative partner.",
    nextStepNote:
      "Your report is in the partner review queue for this district. Check this page for status updates as they are posted.",
    accentClass: "border-l-4 border-[#0d5c3f]",
    badgeClass: "bg-[#0d5c3f]/10 text-[#0d5c3f] border-[#0d5c3f]/30",
  },
  queued_for_outreach: {
    badge: "Queued for District Outreach",
    headline: "Approved and logged in the district demand queue",
    description:
      "You approved this report, and it is now counted toward local issue demand in this Council District—even though an active partner or verified contact is not live here yet.",
    nextStepNote:
      "Your report stays preserved in our district demand log to support future outreach. For direct city agency work orders, also submit via NYC 311 (or 911 in an emergency).",
    accentClass: "border-l-4 border-[#4d5a52]",
    badgeClass: "bg-[#1b1f1d]/8 text-[#1b1f1d] border-[#1b1f1d]/20",
  },
};

export function normalizeRoutingStatus(
  routingStatus: string | null | undefined,
  residentApprovedAt: string | null | undefined,
): RoutingStatus {
  if (
    routingStatus === "dispatched" ||
    routingStatus === "assigned_to_pilot" ||
    routingStatus === "queued_for_outreach" ||
    routingStatus === "pending_approval"
  ) {
    return routingStatus;
  }
  return residentApprovedAt ? "queued_for_outreach" : "pending_approval";
}

interface RoutingStatusCardProps {
  routingStatus: string | null | undefined;
  residentApprovedAt?: string | null;
  districtNumber?: number | null;
}

export function RoutingStatusCard({
  routingStatus,
  residentApprovedAt,
  districtNumber,
}: RoutingStatusCardProps) {
  const resolved = normalizeRoutingStatus(routingStatus, residentApprovedAt);
  const spec = ROUTING_COPY[resolved];

  return (
    <section
      aria-label="Routing and demand status"
      className={`rounded-xl border border-[#1b1f1d]/15 bg-white p-5 shadow-2xs sm:p-6 ${spec.accentClass}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          style={{ fontFamily: SANS }}
          className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-extrabold tracking-wide ${spec.badgeClass}`}
        >
          {spec.badge}
        </span>
        {typeof districtNumber === "number" && (
          <span
            style={{ fontFamily: SANS }}
            className="text-xs font-bold uppercase tracking-wider text-[#4d5a52]"
          >
            NYC Council District {districtNumber}
          </span>
        )}
      </div>

      <h2
        style={{ fontFamily: SANS }}
        className="mt-3.5 text-lg font-extrabold leading-snug text-[#1b1f1d] sm:text-xl"
      >
        {spec.headline}
      </h2>

      <p className="mt-2 text-sm leading-6 text-[#3d4a42]">{spec.description}</p>

      <p className="mt-3 rounded-lg bg-[#f7f6f1] px-3.5 py-2.5 text-xs leading-5 text-[#4d5a52]">
        {spec.nextStepNote}
      </p>
    </section>
  );
}