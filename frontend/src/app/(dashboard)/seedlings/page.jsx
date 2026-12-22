"use client";
import { useState } from "react";
import { useAuth } from "@/features/auth/auth-context";
import { SeedlingBatches } from "@/features/nursery/seedling-batches";
import Link from "next/link";
import { QrCode, History } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { FilterBar } from "@/components/shared/filter-bar";
import { DemoModuleNotice } from "@/components/shared/demo-notice";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import { DEMO_BATCHES } from "@/features/demo/preview-data";
import { formatNumber } from "@/lib/utils";
function DemoSeedlingsPage() {
    const [search, setSearch] = useState("");
    const [stage, setStage] = useState("ALL");
    const filtered = DEMO_BATCHES.filter((b) => {
        const matchesSearch = b.id.toLowerCase().includes(search.toLowerCase()) ||
            b.crop.toLowerCase().includes(search.toLowerCase());
        const matchesStage = stage === "ALL" || b.stage === stage;
        return matchesSearch && matchesStage;
    });
    return (<div className="space-y-6">
      <PageHeader title="Seedling Batches & Lifecycle" description="Track sowing counts, germination yield, mortality, transplanting readiness, and QR passports." breadcrumbs={[{ label: "Home", href: "/" }, { label: "Seedling Batches" }]}/>

      <DemoModuleNotice moduleName="Seedling Lifecycle Management (Module 7)"/>

      <FilterBar search={search} onSearchChange={setSearch} placeholder="Search batch ID or crop...">
        <Select value={stage} onChange={(e) => setStage(e.target.value)} aria-label="Filter stage" className="h-10 w-48">
          <option value="ALL">All lifecycle stages</option>
          <option value="Ready for Transplant">Ready for Transplant</option>
          <option value="Vegetative Growth">Vegetative Growth</option>
          <option value="Hardening">Hardening</option>
        </Select>
      </FilterBar>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {filtered.map((batch) => {
            const germPct = Math.round((batch.germinatedCount / batch.sownCount) * 100);
            return (<Card key={batch.id}>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-medium text-[#0A5030]">
                    {batch.id}
                  </span>
                  <StatusBadge label={batch.stage} tone="success"/>
                </div>
                <CardTitle className="mt-2">{batch.crop}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <p className="text-xs text-[#64748B]">
                  {batch.nursery} · {batch.section} · Age {batch.ageDays} days
                </p>

                <div className="grid grid-cols-2 gap-2 rounded-[10px] border border-[#E2E8E3] bg-[#F7F9F7] p-3 text-xs">
                  <div>
                    <span className="text-[#64748B]">Sown</span>
                    <p className="font-medium tabular-nums">{formatNumber(batch.sownCount)}</p>
                  </div>
                  <div>
                    <span className="text-[#64748B]">Germinated ({germPct}%)</span>
                    <p className="font-medium tabular-nums">
                      {formatNumber(batch.germinatedCount)}
                    </p>
                  </div>
                  <div>
                    <span className="text-[#64748B]">Available</span>
                    <p className="font-medium text-[#0A5030] tabular-nums">
                      {formatNumber(batch.availableCount)}
                    </p>
                  </div>
                  <div>
                    <span className="text-[#64748B]">Mortality</span>
                    <p className="font-medium text-[#B42318] tabular-nums">
                      {formatNumber(batch.mortalityCount)}
                    </p>
                  </div>
                </div>

                <div className="flex gap-2 pt-1">
                  <Button asChild size="sm" className="flex-1">
                    <Link href={`/seedlings/${batch.id}/timeline`}>
                      <History className="h-3.5 w-3.5"/>
                      Growth Timeline
                    </Link>
                  </Button>
                  <Button asChild size="sm" variant="outline">
                    <Link href="/verify">
                      <QrCode className="h-3.5 w-3.5"/>
                      Verify QR
                    </Link>
                  </Button>
                </div>
              </CardContent>
            </Card>);
        })}
      </div>
    </div>);
}

export default function SeedlingsPage() {
  const { isLoading, isAuthenticated, role } = useAuth();
  const nursery = isAuthenticated && role === "nursery";
  if (isLoading) return <p>Loading your nursery batches…</p>;
  if (nursery) return <SeedlingBatches/>;
  return <DemoSeedlingsPage/>;
}
