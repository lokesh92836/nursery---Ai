"use client";

import Link from "next/link";
import { WifiOff, QrCode, Sprout, RefreshCw } from "lucide-react";

export default function OfflinePage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F7F9F7] px-4 py-12 text-[#17251D]">
      <div className="w-full max-w-md rounded-2xl border border-[#DCE8DD] bg-white p-6 text-center shadow-sm sm:p-8">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#EDF6EC] text-[#0A5030]">
          <WifiOff className="h-7 w-7" aria-hidden="true" />
        </div>
        <h1 className="mt-4 text-2xl font-bold tracking-tight text-[#14301F]">
          You are offline
        </h1>
        <p className="mt-2 text-sm leading-6 text-[#64748B]">
          KrishiNest AI saved your core shell and recent nursery lists. Edits and QR scans queued while offline will sync automatically when your connection returns.
        </p>

        <div className="mt-6 grid gap-2.5 text-left">
          <Link
            href="/qr-check"
            className="flex items-center gap-3 rounded-xl border border-[#DCE8DD] bg-[#F7FAF7] px-4 py-3 text-sm font-medium text-[#0A5030] hover:bg-[#EDF6EC]"
          >
            <QrCode className="h-4 w-4 shrink-0" />
            Open QR Scanner / Queue
          </Link>
          <Link
            href="/seedlings"
            className="flex items-center gap-3 rounded-xl border border-[#DCE8DD] bg-[#F7FAF7] px-4 py-3 text-sm font-medium text-[#0A5030] hover:bg-[#EDF6EC]"
          >
            <Sprout className="h-4 w-4 shrink-0" />
            View Cached Seedling Batches
          </Link>
          <Link
            href="/seeds"
            className="flex items-center gap-3 rounded-xl border border-[#DCE8DD] bg-[#F7FAF7] px-4 py-3 text-sm font-medium text-[#0A5030] hover:bg-[#EDF6EC]"
          >
            <Sprout className="h-4 w-4 shrink-0" />
            View Cached Seed Inventory
          </Link>
        </div>

        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#0A5030] px-4 py-3 text-sm font-semibold text-white hover:bg-[#063820]"
        >
          <RefreshCw className="h-4 w-4" />
          Try reconnecting
        </button>
      </div>
    </div>
  );
}
