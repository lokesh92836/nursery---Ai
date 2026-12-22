import Link from "next/link";
import { ArrowRight, QrCode, Sprout } from "lucide-react";
import { Timeline } from "@/components/shared/timeline";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DEMO_BATCHES, DEMO_TIMELINE } from "@/features/demo/preview-data";
import { formatNumber } from "@/lib/utils";

export default function PublicSeedlingPage() {
  return (
    <div className="flex min-h-screen flex-col bg-[#F7F9F7] text-[#17251D]">
      
      <main className="mx-auto w-full max-w-7xl flex-1 space-y-10 px-4 py-10 sm:px-6 lg:py-14">
        <section className="max-w-3xl space-y-4">
          <p className="inline-flex items-center gap-2 rounded-full bg-[#DCEEE3] px-3 py-1 text-xs font-medium text-[#063820]">
            <Sprout className="h-4 w-4" aria-hidden="true" />
            Public seedling information
          </p>
          <h1 className="text-2xl font-bold leading-tight sm:text-4xl lg:text-5xl">
            Follow every seedling from sowing to transplant
          </h1>
          <p className="text-base leading-relaxed text-[#64748B] sm:text-lg">
            Explore sample growth stages, germination rates, quality grades, and
            public QR passports. Full nursery management tools stay in the dashboard.
          </p>
        </section>

        <section aria-labelledby="seedling-batches-heading" className="space-y-4">
          <div>
            <h2 id="seedling-batches-heading" className="text-2xl font-semibold">
              Sample seedling batches
            </h2>
            <p className="mt-1 text-sm text-[#64748B]">
              Example records for preview; these are not live nursery inventory.
            </p>
          </div>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {DEMO_BATCHES.map((batch) => {
              const germination = Math.round(
                (batch.germinatedCount / batch.sownCount) * 100
              );
              return (
                <Card key={batch.id}>
                  <CardHeader className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-medium text-[#0A5030]">
                        {batch.id}
                      </span>
                      <StatusBadge label={batch.grade} tone="success" />
                    </div>
                    <CardTitle>{batch.crop}</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4 text-sm">
                    <p className="text-[#64748B]">
                      {batch.nursery} · {batch.ageDays} days
                    </p>
                    <div className="grid grid-cols-2 gap-3 rounded-xl bg-[#F7F9F7] p-3">
                      <div>
                        <p className="text-xs text-[#64748B]">Growth stage</p>
                        <p className="mt-1 font-medium">{batch.stage}</p>
                      </div>
                      <div>
                        <p className="text-xs text-[#64748B]">Germination</p>
                        <p className="mt-1 font-medium">{germination}%</p>
                      </div>
                      <div>
                        <p className="text-xs text-[#64748B]">Sown</p>
                        <p className="mt-1 font-medium">
                          {formatNumber(batch.sownCount)}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-[#64748B]">Available</p>
                        <p className="mt-1 font-medium">
                          {formatNumber(batch.availableCount)}
                        </p>
                      </div>
                    </div>
                    <Button asChild variant="outline" className="w-full">
                      <Link href="/verify">
                        <QrCode className="h-4 w-4" aria-hidden="true" />
                        Open QR verifier
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </Link>
                    </Button>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </section>

        <section className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Example growth timeline</CardTitle>
            </CardHeader>
            <CardContent>
              <Timeline entries={DEMO_TIMELINE} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>How quality grades work</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm leading-relaxed text-[#64748B]">
              <p>
                Seedling grades summarize observable batch quality such as
                germination, growth uniformity, and transplant readiness.
              </p>
              <ul className="space-y-2">
                <li><strong className="text-[#17251D]">Grade A:</strong> strong, uniform growth and ready or near-ready seedlings.</li>
                <li><strong className="text-[#17251D]">Grade B:</strong> healthy seedlings that may need additional growing time.</li>
                <li><strong className="text-[#17251D]">Grade C:</strong> needs review or additional care before transplanting.</li>
              </ul>
              <Button asChild variant="secondary">
                <Link href="/verify">Scan a plant passport</Link>
              </Button>
            </CardContent>
          </Card>
        </section>
      </main>
      
    </div>
  );
}
