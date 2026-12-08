import Link from "next/link";

export default function RespondPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#fcfbf9] px-4 py-10 text-neutral-900">
      <section className="w-full max-w-md space-y-4 rounded-2xl border border-neutral-200 bg-white p-7 shadow-sm">
        <Link href="/" className="text-sm font-black tracking-tight">
          STANCE
        </Link>
        <h1 className="text-2xl font-extrabold">Official response links are not active</h1>
        <p className="text-sm leading-6 text-neutral-600">
          This pilot uses an authenticated representative dashboard. It does
          not send reports to officials by email or accept email response links.
        </p>
        <Link
          href="/"
          className="inline-flex min-h-11 items-center rounded-lg bg-neutral-900 px-4 text-sm font-bold text-white"
        >
          Return to STANCE
        </Link>
      </section>
    </main>
  );
}
