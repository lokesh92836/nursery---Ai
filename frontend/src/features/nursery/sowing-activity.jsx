"use client";

import Link from "next/link";
import { spaceName } from "@/features/nursery/space-name";

const types = { polyhouse: "Polyhouse", shed: "Shed", shade_net: "Shade net" };
const count = value => Number(value || 0).toLocaleString();

export function SowingActivity({ spaces, batches }) {
  const knownIds = new Set(spaces.map(space => space.id));
  const groups = spaces.map(space => ({ space, batches: batches.filter(batch => batch.shed_id === space.id) })).filter(group => group.batches.length);
  const unassigned = batches.filter(batch => !knownIds.has(batch.shed_id));
  if (unassigned.length) groups.push({ space: null, batches: unassigned });
  return <section className="rounded-xl border bg-white p-5">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-lg font-semibold">Sowing activity</h2><p className="mt-1 text-sm text-[#64748B]">Batches recorded in your growing spaces, including sown seeds and current plant counts.</p></div><Link href="/seedlings" className="text-sm font-medium text-[#0A5030]">Manage seedlings →</Link></div>
    {!groups.length ? <p className="mt-4 rounded-lg bg-[#F6FAF7] p-4 text-sm text-[#64748B]">No sowing records yet. Add a batch on the Seedlings page to see it here.</p> : <div className="mt-5 grid gap-4 lg:grid-cols-2">{groups.map(({ space, batches: records }) => <article key={space?.id || "unassigned"} className="rounded-xl border border-[#dce9df] bg-[#f8fbf8] p-4">
      <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-xs font-medium uppercase tracking-wide text-[#53765e]">{space ? (types[space.structure_type] || "Shed") : "Growing space unavailable"}{space?.is_sample ? " · Sample data" : ""}</p><h3 className="mt-1 font-semibold text-[#153c27]">{space ? spaceName(space) : "Unassigned batches"}</h3></div><span className="rounded-full bg-white px-3 py-1 text-xs text-[#456551]">{records.length} {records.length === 1 ? "batch" : "batches"}</span></div>
      <div className="mt-3 space-y-2">{records.slice().sort((a, b) => (b.sowing_date || "").localeCompare(a.sowing_date || "")).map(batch => <div key={batch.id} className="rounded-lg border border-[#e4ede5] bg-white p-3"><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-semibold text-[#173d28]">{batch.crop} · {batch.variety}{batch.is_sample && <span className="ml-2 text-xs font-normal text-amber-800">Sample</span>}</p><p className="mt-1 text-xs text-[#607267]">{batch.section || "No section"} · Sown {batch.sowing_date || "Not recorded"}</p></div><span className="rounded-full bg-[#eef6ef] px-2 py-1 text-xs text-[#386747]">{batch.growth_stage || "Unknown stage"} · {batch.status || "Unknown status"}</span></div><dl className="mt-3 grid grid-cols-3 gap-2 text-sm"><div><dt className="text-xs text-[#64748B]">Seeds sown</dt><dd className="font-semibold">{count(batch.seed_quantity)}</dd></div><div><dt className="text-xs text-[#64748B]">Germinated</dt><dd className="font-semibold">{count(batch.germinated_count)}</dd></div><div><dt className="text-xs text-[#64748B]">Current plants</dt><dd className="font-semibold">{count(batch.plant_count)}</dd></div></dl></div>)}</div>
    </article>)}</div>}
  </section>;
}
