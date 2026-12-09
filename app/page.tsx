"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ReportModal } from "@/src/components/ReportModal";
import type { AddressSuggestion, ReportForm } from "@/src/types";

const SANS = '"Helvetica Neue", "Arial Nova", Arial, sans-serif';
const SERIF = 'Georgia, "Iowan Old Style", "Palatino Linotype", serif';

const DISTRICT_PENDING = "Resolving Council District...";
const DISTRICT_UNRESOLVED = "Council District not resolved";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type GeosearchFeature = {
  properties?: { label?: string; postalcode?: string };
  geometry?: { coordinates?: [number, number] };
};

type GeosearchResponse = {
  features?: GeosearchFeature[];
};

type DistrictResolveResponse = {
  districtId?: string | null;
  districtName?: string | null;
  error?: string;
};

export type ReportResponse = {
  reportId?: string;
  status?: string;
  moderationStatus?: string;
  districtNumber?: number;
  message?: string;
  error?: string;
};

const DEFAULT_FORM: ReportForm = {
  title: "",
  description: "",
  category: "Infrastructure",
  reporterEmail: "",
  zip_code: "",
  urgency: "Medium Baseline",
  photoPath: "",
};

const WORKFLOW_STEPS = [
  {
    step: "01",
    title: "Pin the block",
    description:
      "Search an NYC address or use your location. We resolve the exact Council District so your report lands in the right local record.",
  },
  {
    step: "02",
    title: "Verify via email",
    description:
      "No account creation or passwords. One confirmation link in your inbox proves a real resident stands behind the report.",
  },
  {
    step: "03",
    title: "Approve to count",
    description:
      "Review and approve on your status page. Approved reports route where active partners are live and build your district's demand record where outreach is expanding.",
  },
] as const;

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "An unexpected error occurred.";
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function mapGeosearchFeatures(data: GeosearchResponse): AddressSuggestion[] {
  const mapped: AddressSuggestion[] = [];
  for (const feature of data.features ?? []) {
    const coordinates = feature.geometry?.coordinates;
    const label = feature.properties?.label;
    if (
      !label ||
      !coordinates ||
      coordinates.length < 2 ||
      !Number.isFinite(coordinates[0]) ||
      !Number.isFinite(coordinates[1])
    ) {
      continue;
    }
    mapped.push({
      display_name: label,
      zip: feature.properties?.postalcode ?? "",
      lat: coordinates[1],
      lon: coordinates[0],
    });
  }
  return mapped;
}

function useReportLocation(onZipResolved: (zip: string) => void) {
  const [addressInput, setAddressInput] = useState("");
  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>([]);
  const [selectedLocation, setSelectedLocation] = useState<[number, number] | null>(null);
  const [districtName, setDistrictName] = useState<string | null>(null);
  const [selectedDistrictId, setSelectedDistrictId] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState("");

  const geosearchAbortRef = useRef<AbortController | null>(null);
  const districtAbortRef = useRef<AbortController | null>(null);

  const cancelPendingRequests = useCallback(() => {
    geosearchAbortRef.current?.abort();
    geosearchAbortRef.current = null;
    districtAbortRef.current?.abort();
    districtAbortRef.current = null;
  }, []);

  useEffect(() => cancelPendingRequests, [cancelPendingRequests]);

  const resolveDistrictForPoint = useCallback(async (latitude: number, longitude: number) => {
    districtAbortRef.current?.abort();
    const controller = new AbortController();
    districtAbortRef.current = controller;

    setLocationError("");
    setDistrictName(DISTRICT_PENDING);
    setSelectedDistrictId(null);

    try {
      const response = await fetch(
        `/api/districts/resolve?lat=${encodeURIComponent(String(latitude))}&lng=${encodeURIComponent(String(longitude))}`,
        { signal: controller.signal, cache: "no-store" },
      );
      const result = (await response.json()) as DistrictResolveResponse;
      if (controller.signal.aborted) return;

      if (!response.ok || !result.districtId || !result.districtName) {
        setDistrictName(DISTRICT_UNRESOLVED);
        setLocationError(
          result.error ?? "We could not verify this Council District. Select the location again.",
        );
        return;
      }

      setSelectedDistrictId(result.districtId);
      setDistrictName(result.districtName);
    } catch (error: unknown) {
      if (isAbortError(error) || controller.signal.aborted) return;
      console.error("District resolution failed:", getErrorMessage(error));
      setDistrictName(DISTRICT_UNRESOLVED);
      setLocationError("We could not verify this Council District. Select the location again.");
    }
  }, []);

  const handleAddressSearch = useCallback(
    async (query: string) => {
      geosearchAbortRef.current?.abort();
      districtAbortRef.current?.abort();

      setAddressInput(query);
      setSuggestions([]);
      setSelectedLocation(null);
      setDistrictName(null);
      setSelectedDistrictId(null);
      setLocationError("");
      onZipResolved("");

      if (query.trim().length < 3) {
        setLocating(false);
        return;
      }

      const controller = new AbortController();
      geosearchAbortRef.current = controller;
      setLocating(true);

      try {
        const response = await fetch(`/api/geosearch?text=${encodeURIComponent(query)}`, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!response.ok) {
          throw new Error("Address search failed. Please try again.");
        }

        const data = (await response.json()) as GeosearchResponse;
        if (controller.signal.aborted) return;

        const mapped = mapGeosearchFeatures(data);
        setSuggestions(mapped);
        if (mapped.length === 0) {
          setLocationError("No matching NYC address found. Try a street number and borough.");
        }
      } catch (error: unknown) {
        if (isAbortError(error) || controller.signal.aborted) return;
        console.error("Address search failed:", getErrorMessage(error));
        setSuggestions([]);
        setLocationError("We could not search this address. Please try again.");
      } finally {
        if (!controller.signal.aborted) {
          setLocating(false);
        }
      }
    },
    [onZipResolved],
  );

  const handleSelectSuggestion = useCallback(
    (suggestion: AddressSuggestion) => {
      geosearchAbortRef.current?.abort();
      setAddressInput(suggestion.display_name);
      setSuggestions([]);
      setLocationError("");
      setSelectedDistrictId(null);

      const lat = suggestion.lat;
      const lon = suggestion.lon;

      if (
        typeof lat !== "number" ||
        typeof lon !== "number" ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lon)
      ) {
        setSelectedLocation(null);
        setDistrictName(DISTRICT_UNRESOLVED);
        setLocationError("That address lacks valid coordinates. Choose another result.");
        return;
      }

      setSelectedLocation([lat, lon]);
      onZipResolved(suggestion.zip || "");
      void resolveDistrictForPoint(lat, lon);
    },
    [onZipResolved, resolveDistrictForPoint],
  );

  const handleUseMyLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setLocationError("Geolocation is not supported in this browser.");
      return;
    }

    geosearchAbortRef.current?.abort();
    setLocating(true);
    setLocationError("");
    setDistrictName(null);
    setSelectedLocation(null);
    setSelectedDistrictId(null);
    setSuggestions([]);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude } = position.coords;
        setSelectedLocation([latitude, longitude]);
        setAddressInput("Current location");
        setLocating(false);
        void resolveDistrictForPoint(latitude, longitude);
      },
      (error) => {
        setLocationError(error.message || "We could not access your location.");
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  }, [resolveDistrictForPoint]);

  const resetLocation = useCallback(() => {
    cancelPendingRequests();
    setAddressInput("");
    setSuggestions([]);
    setSelectedLocation(null);
    setDistrictName(null);
    setSelectedDistrictId(null);
    setLocationError("");
    setLocating(false);
  }, [cancelPendingRequests]);

  return {
    addressInput,
    suggestions,
    selectedLocation,
    districtName,
    selectedDistrictId,
    locating,
    locationError,
    handleAddressSearch,
    handleSelectSuggestion,
    handleUseMyLocation,
    resetLocation,
  };
}

function validateSubmission(
  form: ReportForm,
  selectedLocation: [number, number] | null,
  selectedDistrictId: string | null,
  districtName: string | null,
): string | null {
  const title = form.title.trim();
  const description = form.description.trim();
  const reporterEmail = (form.reporterEmail ?? "").trim();

  if (title.length < 5 || title.length > 120) {
    return "Title must be between 5 and 120 characters.";
  }
  if (description.length < 10 || description.length > 2000) {
    return "Description must be between 10 and 2,000 characters.";
  }
  if (!EMAIL_PATTERN.test(reporterEmail) || reporterEmail.length > 254) {
    return "Enter a valid email address.";
  }
  if (!selectedLocation) {
    return "Select a valid NYC address or use your current location.";
  }
  if (
    !selectedDistrictId ||
    !districtName ||
    districtName === DISTRICT_UNRESOLVED ||
    districtName === DISTRICT_PENDING
  ) {
    return "Wait for Council District verification to complete before submitting.";
  }

  return null;
}

export default function HomePage() {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [form, setForm] = useState<ReportForm>(DEFAULT_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const [success, setSuccess] = useState<ReportResponse | null>(null);
  const [captchaToken, setCaptchaToken] = useState("");

  const handleZipResolved = useCallback((zip: string) => {
    setForm((previous) => ({ ...previous, zip_code: zip }));
  }, []);

  const {
    addressInput,
    suggestions,
    selectedLocation,
    districtName,
    selectedDistrictId,
    locating,
    locationError,
    handleAddressSearch,
    handleSelectSuggestion,
    handleUseMyLocation,
    resetLocation,
  } = useReportLocation(handleZipResolved);

  const resetAll = useCallback(() => {
    setForm(DEFAULT_FORM);
    setCaptchaToken("");
    setFormError("");
    resetLocation();
  }, [resetLocation]);

  const openReportModal = () => {
    setSuccess(null);
    resetAll();
    setIsModalOpen(true);
  };

  const closeReportModal = () => {
    if (submitting) return;
    resetAll();
    setIsModalOpen(false);
  };

  const handleSubmitReport = async () => {
    const validationError = validateSubmission(
      form,
      selectedLocation,
      selectedDistrictId,
      districtName,
    );
    if (validationError) {
      setFormError(validationError);
      return;
    }

    if (!selectedLocation || !selectedDistrictId) return;

    setSubmitting(true);
    setFormError("");

    try {
      const response = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: form.title.trim(),
          description: form.description.trim(),
          category: form.category,
          reporterEmail: (form.reporterEmail ?? "").trim(),
          lat: selectedLocation[0],
          lng: selectedLocation[1],
          districtId: selectedDistrictId,
          photoPath: form.photoPath || null,
          captchaToken,
        }),
      });

      const result = (await response.json()) as ReportResponse;
      if (!response.ok) {
        throw new Error(result.error || "We could not save your report.");
      }

      setSuccess(result);
      setIsModalOpen(false);
      resetAll();
    } catch (error: unknown) {
      console.error("Report submission failed:", getErrorMessage(error));
      setCaptchaToken("");
      setFormError(getErrorMessage(error) || "We could not save your report. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f7f6f1] text-[#1b1f1d]" style={{ fontFamily: SERIF }}>
      <header className="sticky top-0 z-20 border-b border-[#1b1f1d]/15 bg-[#f7f6f1]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-4 sm:px-8">
          <div className="flex flex-wrap items-baseline gap-3">
            <span
              className="text-xl font-black tracking-tight text-[#1b1f1d]"
              style={{ fontFamily: SANS }}
            >
              STANCE
            </span>
            <span className="text-xs font-semibold uppercase tracking-wider text-[#4d5a52]">
              51 NYC Council Districts
            </span>
          </div>
          <button
            type="button"
            onClick={openReportModal}
            style={{ fontFamily: SANS }}
            className="rounded-lg bg-[#0d5c3f] px-4 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-[#094730] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0d5c3f]"
          >
            Report an issue
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-5 pb-24 pt-8 sm:px-8 sm:pt-12">
        {success && (
          <div
            role="status"
            className="mb-8 flex items-start justify-between gap-4 rounded-r-xl border-l-4 border-[#f7b500] bg-white px-5 py-4 text-[15px] leading-6 shadow-xs"
          >
            <p>
              {success.message ??
                "Your report is saved pending email verification. Check your inbox for your verification link."}
            </p>
            <button
              type="button"
              onClick={() => setSuccess(null)}
              style={{ fontFamily: SANS }}
              className="shrink-0 text-sm font-bold text-[#1b1f1d] underline underline-offset-4 hover:text-[#0d5c3f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0d5c3f]"
            >
              Dismiss
            </button>
          </div>
        )}

        <section
          aria-labelledby="hero-title"
          className="rounded-[22px] bg-[#0d5c3f] p-3 shadow-sm transition-opacity duration-500 sm:p-4"
        >
          <div className="relative rounded-[15px] border-2 border-[#f7f6f1] px-6 py-14 sm:px-14 sm:py-20">
            {["left-4 top-4", "right-4 top-4", "bottom-4 left-4", "bottom-4 right-4"].map(
              (position) => (
                <span
                  key={position}
                  aria-hidden="true"
                  className={`absolute h-2.5 w-2.5 rounded-full bg-[#f7f6f1]/70 ${position}`}
                />
              ),
            )}

            <p
              className="text-xs font-extrabold uppercase tracking-[0.18em] text-[#f7b500]"
              style={{ fontFamily: SANS }}
            >
              Citywide Civic Demand Record
            </p>

            <h1
              id="hero-title"
              className="mt-4 max-w-4xl text-[clamp(2.75rem,8.8vw,6.5rem)] font-extrabold leading-[0.95] tracking-[-0.045em] text-[#f7f6f1]"
              style={{ fontFamily: SANS }}
            >
              Report it.
              <br />
              Make it count.
            </h1>

            <p className="mt-7 max-w-2xl text-[1.0625rem] leading-[1.72] text-[#e2efe8]">
              Neighborhood problems get lost when they stay scattered. Pin an issue
              anywhere across all 51 NYC Council districts—no account required—and
              turn verified, resident-approved reports into lasting local proof.
            </p>

            <div className="mt-9 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={openReportModal}
                style={{ fontFamily: SANS }}
                className="rounded-lg bg-[#f7b500] px-7 py-4 text-base font-extrabold text-[#1b1f1d] transition hover:bg-[#ffc933] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#f7f6f1]"
              >
                Pin an issue on your block
              </button>
              <a
                href="#how-it-works"
                style={{ fontFamily: SANS }}
                className="rounded-lg border border-[#f7f6f1]/40 px-5 py-3.5 text-sm font-bold text-[#f7f6f1] transition hover:border-[#f7f6f1] hover:bg-[#f7f6f1]/10 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#f7f6f1]"
              >
                How verification &amp; routing work
              </a>
            </div>
          </div>
        </section>

        <section
          id="how-it-works"
          aria-labelledby="steps-title"
          className="mt-20 grid scroll-mt-24 gap-10 md:grid-cols-[minmax(0,1fr)_minmax(0,1.65fr)] md:gap-16"
        >
          <div>
            <h2
              id="steps-title"
              className="text-3xl font-extrabold leading-tight tracking-tight sm:text-4xl"
              style={{ fontFamily: SANS }}
            >
              Built for verification and resident consent
            </h2>
            <p className="mt-4 text-base leading-7 text-[#3d4a42]">
              Every report moves through a clear chain of custody: location check,
              email verification, and explicit approval before entering district
              routing or outreach records.
            </p>
          </div>

          <ol className="divide-y divide-[#1b1f1d]/15 border-y border-[#1b1f1d]/15">
            {WORKFLOW_STEPS.map((item) => (
              <li
                key={item.step}
                className="grid grid-cols-[3.5rem_1fr] gap-4 py-6 sm:grid-cols-[4.5rem_1fr]"
              >
                <span
                  aria-hidden="true"
                  className="text-4xl font-extrabold leading-none text-[#0d5c3f] sm:text-5xl"
                  style={{ fontFamily: SANS }}
                >
                  {item.step}
                </span>
                <div>
                  <h3 className="text-xl font-bold" style={{ fontFamily: SANS }}>
                    {item.title}
                  </h3>
                  <p className="mt-1.5 max-w-lg leading-[1.7] text-[#3d4a42]">
                    {item.description}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section
          aria-labelledby="value-title"
          className="mt-20 grid gap-10 md:grid-cols-[minmax(0,1fr)_minmax(0,1.65fr)] md:gap-16"
        >
          <div>
            <h2
              id="value-title"
              className="text-3xl font-extrabold leading-tight tracking-tight sm:text-4xl"
              style={{ fontFamily: SANS }}
            >
              Why citywide demand tracking matters
            </h2>
            <p className="mt-4 text-base leading-7 text-[#3d4a42]">
              Partner coverage grows district by district, but neighborhood evidence
              starts on the street.
            </p>
          </div>

          <dl className="grid gap-6 sm:grid-cols-2">
            <div className="rounded-xl border border-[#1b1f1d]/15 bg-white p-6 shadow-2xs">
              <dt
                className="border-l-4 border-[#0d5c3f] pl-3.5 text-lg font-extrabold"
                style={{ fontFamily: SANS }}
              >
                All 51 districts open
              </dt>
              <dd className="mt-2.5 text-sm leading-6 text-[#3d4a42]">
                Residents in every Council district can submit, verify, and approve
                reports. Where active partners exist, reports route for review;
                where outreach is building, approved reports stay logged in the
                district demand queue.
              </dd>
            </div>

            <div className="rounded-xl border border-[#1b1f1d]/15 bg-white p-6 shadow-2xs">
              <dt
                className="border-l-4 border-[#f7b500] pl-3.5 text-lg font-extrabold"
                style={{ fontFamily: SANS }}
              >
                Supplement to 311, not a substitute
              </dt>
              <dd className="mt-2.5 text-sm leading-6 text-[#3d4a42]">
                Use 911 for emergencies and NYC 311 for direct agency work orders.
                Use STANCE to maintain a clean, resident-approved record of
                recurring block issues and support district-level accountability.
              </dd>
            </div>
          </dl>
        </section>
      </main>

      <footer className="border-t border-[#1b1f1d]/15 bg-[#f7f6f1]">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-5 py-8 text-sm leading-6 text-[#4d5a52] sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <p>
            STANCE operates across all 51 NYC Council districts. Your email
            verifies your report and is kept private unless you approve routing.
          </p>
          <Link
            href="/pilot"
            style={{ fontFamily: SANS }}
            className="shrink-0 font-bold text-[#0d5c3f] underline-offset-4 hover:underline"
          >
            Partner portal
          </Link>
        </div>
      </footer>

      {isModalOpen && (
        <ReportModal
          isEditing={false}
          form={form}
          setForm={setForm}
          addressInput={addressInput}
          districtName={districtName}
          suggestions={suggestions}
          locating={locating}
          formError={formError}
          submitting={submitting}
          locationError={locationError}
          onAddressSearch={handleAddressSearch}
          onUseMyLocation={handleUseMyLocation}
          onSelectSuggestion={handleSelectSuggestion}
          onClose={closeReportModal}
          onSubmit={handleSubmitReport}
          captchaToken={captchaToken}
          onCaptchaTokenChange={setCaptchaToken}
        />
      )}
    </div>
  );
}