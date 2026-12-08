import type { Metadata } from "next";
import { VerificationClient } from "./VerificationClient";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

interface VerificationPageProps {
  searchParams: Promise<{
    token?: string | string[];
    status?: string | string[];
  }>;
}

export default async function VerificationPage({
  searchParams,
}: VerificationPageProps) {
  const params = await searchParams;
  const token = typeof params.token === "string" ? params.token : "";
  const statusToken = typeof params.status === "string" ? params.status : "";

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#fcfbf9] px-4 py-10 text-neutral-900">
      <VerificationClient token={token} statusToken={statusToken} />
    </main>
  );
}
