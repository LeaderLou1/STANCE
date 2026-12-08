"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";

const TOKEN_PATTERN = /^[0-9a-f]{64}$/;

interface VerificationClientProps {
  token: string;
  statusToken: string;
}

export function VerificationClient({
  token,
  statusToken,
}: VerificationClientProps) {
  const router = useRouter();
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState("");

  const verify = async () => {
    if (!TOKEN_PATTERN.test(token) || !TOKEN_PATTERN.test(statusToken)) {
      setError("This verification link is invalid or has expired.");
      return;
    }

    setVerifying(true);
    setError("");
    try {
      const response = await fetch("/api/reports/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
        cache: "no-store",
      });
      const result = (await response.json()) as {
        error?: string;
        ok?: boolean;
      };

      if (!response.ok || !result.ok) {
        throw new Error(
          result.error ?? "Unable to verify your email address.",
        );
      }

      router.replace(`/status/${statusToken}`);
    } catch (verificationError) {
      setError(
        verificationError instanceof Error
          ? verificationError.message
          : "Unable to verify your email address.",
      );
    } finally {
      setVerifying(false);
    }
  };

  return (
    <section className="w-full max-w-md space-y-4 rounded-2xl border border-neutral-200 bg-white p-7 shadow-sm">
      <Link href="/" className="text-sm font-black tracking-tight text-neutral-900">
        STANCE
      </Link>
      <h1 className="text-2xl font-extrabold">Verify your report email</h1>
      {error ? (
        <div role="alert" className="space-y-3 text-sm text-red-800">
          <p>{error}</p>
          <Link href="/" className="inline-block font-bold underline">
            Return to STANCE
          </Link>
        </div>
      ) : (
        <>
          <p className="text-sm leading-6 text-neutral-600">
            Confirm your email address to continue to your report status page.
          </p>
          <button
            type="button"
            onClick={() => void verify()}
            disabled={verifying}
            className="min-h-11 rounded-lg bg-neutral-900 px-4 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-60"
          >
            {verifying ? "Verifying..." : "Verify email and continue"}
          </button>
        </>
      )}
    </section>
  );
}
