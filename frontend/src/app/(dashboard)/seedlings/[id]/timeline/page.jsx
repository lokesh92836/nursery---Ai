"use client";
import { use, useState } from "react";
import Link from "next/link";
import { QrCode, Plus } from "lucide-react";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, } from "recharts";
import { PageHeader } from "@/components/shared/page-header";
import { Timeline } from "@/components/shared/timeline";
import { ChartCard } from "@/components/shared/chart-card";
import { FileUploader } from "@/components/shared/file-uploader";
import { DemoModuleNotice } from "@/components/shared/demo-notice";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DEMO_BATCHES, DEMO_GROWTH_CHART, DEMO_TIMELINE } from "@/features/demo/preview-data";
export default function SeedlingTimelinePage({ params, }) {
    const { id } = use(params);
    const [showPhotoUpload, setShowPhotoUpload] = useState(false);
    const batch = DEMO_BATCHES.find((b) => b.id === id) ?? DEMO_BATCHES[0];
    return (<div className="space-y-6">
      <PageHeader title={`Growth Timeline — ${batch.id}`} description={`${batch.crop} · ${batch.nursery} (${batch.section})`} breadcrumbs={[
            { label: "Home", href: "/" },
            { label: "Seedlings", href: "/seedlings" },
            { label: "Timeline" },
        ]} actions={<div className="flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <Link href="/verify">
                <QrCode className="h-4 w-4"/>
                Verify QR Passport
              </Link>
            </Button>
            <Button onClick={() => setShowPhotoUpload((v) => !v)}>
              <Plus className="h-4 w-4"/>
              Add growth photo
            </Button>
          </div>}/>

      <DemoModuleNotice moduleName="Seedling Growth Timeline (Module 8)"/>

      {showPhotoUpload && (<Card>
          <CardHeader>
            <CardTitle>Upload Daily/Weekly Seedling Photograph</CardTitle>
          </CardHeader>
          <CardContent>
            <FileUploader bucket="seedling-images" label="Upload dated growth photograph"/>
          </CardContent>
        </Card>)}

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7 space-y-4">
          <h2 className="text-lg font-medium text-[#17251D]">
            Chronological Development Log
          </h2>
          <Timeline entries={DEMO_TIMELINE}/>
        </div>

        <div className="lg:col-span-5 space-y-6">
          <ChartCard title="Observed vs Predicted Height (cm)" description="Measured height compared against growth curve">
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={DEMO_GROWTH_CHART}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E3"/>
                  <XAxis dataKey="day" stroke="#64748B" fontSize={12}/>
                  <YAxis stroke="#64748B" fontSize={12}/>
                  <Tooltip />
                  <Line type="monotone" dataKey="observedCm" name="Observed (cm)" stroke="#0A5030" strokeWidth={2.5} dot={{ r: 4, fill: "#0A5030" }}/>
                  <Line type="monotone" dataKey="predictedCm" name="Predicted (cm)" stroke="#64748B" strokeDasharray="4 4" strokeWidth={2}/>
                </LineChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>
        </div>
      </div>
    </div>);
}
