"use client";

import Link from "next/link";
import {
  Sprout,
  ShieldCheck,
  Database,
  Cpu,
  QrCode,
  Bot,
  Users,
  CheckCircle2,
  ArrowRight,
  Mail,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

const ROLES = [
  {
    title: "Farmers & Growers",
    description:
      "Verify seedling origin via QR passports, manage land parcels and measured soil lab reports, diagnose crop symptoms, and schedule smart irrigation.",
    href: "/farmer",
  },
  {
    title: "Nursery Owners",
    description:
      "Track seed stock, germination yields, batch growth timelines, Digital Nursery Twins, demand forecasts, and unit seedling economics.",
    href: "/nursery",
  },
  {
    title: "Nursery Workers",
    description:
      "Execute daily watering, fertilizing, and measurement tasks for assigned polyhouses and shade-net zones.",
    href: "/worker",
  },
  {
    title: "Agriculture Experts",
    description:
      "Audit AI disease detections and seedling quality grades, approve treatment plans, and curate verified knowledge documents.",
    href: "/expert",
  },
  {
    title: "Platform Administrators",
    description:
      "Verify nursery registrations, monitor FastAPI and cloud integration health, and inspect immutable audit logs.",
    href: "/admin",
  },
];

export default function AboutPage() {
  return (
    <div className="min-h-screen flex flex-col bg-[#F7F9F7] text-[#17251D]">
      

      <main className="flex-1">
        <section className="border-b border-[#E2E8E3] bg-white py-10 sm:py-14">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <div className="max-w-3xl space-y-4">
              <Badge variant="default">
                <Sprout className="h-3.5 w-3.5" />
                About KrishiNest-AI
              </Badge>
              <h1 className="text-2xl font-bold tracking-tight text-[#17251D] sm:text-3xl lg:text-4xl">
                Connecting Seed Provenance, Precision Nurseries, and Field Protection
              </h1>
              <p className="text-base font-normal leading-relaxed text-[#64748B]">
                KrishiNest-AI is an intelligent cloud-mobile precision agriculture platform
                built to eliminate unverified seedling supply, reduce nursery mortality,
                and give farmers actionable guidance in English, తెలుగు, and हिन्दी.
              </p>
              <div className="flex flex-wrap gap-3 pt-2">
                <Button asChild>
                  <Link href="/register">
                    Create Free Account
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </Button>
                <Button asChild variant="outline">
                  <Link href="/verify">
                    <QrCode className="h-4 w-4" />
                    Try QR Passport Verification
                  </Link>
                </Button>
              </div>
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
          <div className="mb-6 max-w-2xl">
            <h2 className="text-xl font-medium text-[#17251D] sm:text-2xl">
              Designed Around Five Agricultural Roles
            </h2>
            <p className="mt-1 text-sm text-[#64748B]">
              Every screen and endpoint is scoped by Firebase Admin role claims so each
              stakeholder sees only authorized workflows.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {ROLES.map((role) => (
              <Card key={role.title} className="flex flex-col justify-between">
                <CardHeader>
                  <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-[10px] bg-[#DCEEE3] text-[#0A5030]">
                    <Users className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <CardTitle>{role.title}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <p className="text-sm text-[#64748B]">{role.description}</p>
                  <Button asChild variant="outline" size="sm">
                    <Link href={role.href}>Open workspace</Link>
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>

        <section
          id="architecture"
          className="border-y border-[#E2E8E3] bg-white py-10 sm:py-14"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 space-y-6">
            <div className="max-w-2xl">
              <h2 className="text-xl font-medium text-[#17251D] sm:text-2xl">
                Privacy &amp; Cloud Architecture
              </h2>
              <p className="mt-1 text-sm text-[#64748B]">
                Zero client-side database bypasses and zero exposed service-role keys.
              </p>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <ShieldCheck className="h-5 w-5 text-[#0A5030]" />
                    FastAPI &amp; Firebase Auth
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-sm text-[#64748B]">
                  FastAPI <code>/api/v1</code> verifies Firebase ID tokens with revocation
                  checks and enforces tenant and role permissions on every protected request.
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Database className="h-5 w-5 text-[#0A5030]" />
                    Firestore &amp; Supabase Storage
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-sm text-[#64748B]">
                  Cloud Firestore stores structured records and audit trails, while private
                  Supabase buckets store media via short-lived signed upload and download
                  URLs.
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Bot className="h-5 w-5 text-[#0A5030]" />
                    Source-Grounded AI
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-sm text-[#64748B]">
                  AI recommendations display uncertainty notes and document citations,
                  never fabricating exact NPK lab readings from photographs.
                </CardContent>
              </Card>
            </div>
          </div>
        </section>

        <section id="safety" className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Cpu className="h-5 w-5 text-[#0A5030]" />
                  AI &amp; IoT Safety Commitments
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2.5 text-sm text-[#17251D]">
                <p className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#0A5030]" />
                  <span>
                    Live hardware telemetry is clearly distinguished from simulated sensor
                    feeds.
                  </span>
                </p>
                <p className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#0A5030]" />
                  <span>
                    Irrigation pump commands require explicit confirmation and remain{" "}
                    <code>Pending ACK</code> until device acknowledgement arrives.
                  </span>
                </p>
                <p className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#0A5030]" />
                  <span>
                    Public QR passports expose only approved batch traceability metadata,
                    protecting private farmer details.
                  </span>
                </p>
              </CardContent>
            </Card>

            <Card className="bg-[#DCEEE3]/40">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Mail className="h-5 w-5 text-[#0A5030]" />
                  Contact KrishiNest Team
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm text-[#17251D]">
                <p className="text-[#64748B]">
                  For nursery onboarding, FPO partnerships, or regional language dataset
                  collaboration:
                </p>
                <p className="font-medium">Email: support@krishinest.ai</p>
                <p className="font-medium">
                  Supported Languages: English, తెలుగు (Telugu), हिन्दी (Hindi)
                </p>
                <Button asChild size="sm">
                  <Link href="/assistant">Ask AI Assistant</Link>
                </Button>
              </CardContent>
            </Card>
          </div>
        </section>
      </main>

      
    </div>
  );
}
