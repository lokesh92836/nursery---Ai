"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import { ShieldCheck, AlertTriangle, ArrowLeft, CheckCircle2, Sprout, Calendar, Package, Building2, ShieldAlert, FileDown } from "lucide-react";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { apiClient } from "@/lib/api-client";
import { triggerPdfDownload } from "@/lib/pdf-download";

function ageDaysFrom(dateText) {
  if (!dateText || !/^\d{4}-\d{2}-\d{2}$/.test(dateText)) return null;
  const days = Math.floor((Date.now() - Date.parse(`${dateText}T00:00:00`)) / 86400000);
  return Number.isFinite(days) && days >= 0 ? days : null;
}

export default function PublicPassportPage({ params }) {
  const { token } = use(params);
  let decodedToken = String(token || "");
  try {
    decodedToken = decodeURIComponent(decodedToken);
  } catch {
    // Keep raw value so malformed percent sequences show a clean not-found state instead of throwing URIError.
  }
  const [passport, setPassport] = useState(null);
  const [verification, setVerification] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [qrDataUrl, setQrDataUrl] = useState(null);
  const [qrLoading, setQrLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    Promise.all([
      apiClient.getPublicPassport(decodedToken),
      apiClient.verifyPublicPassport(decodedToken).catch(() => null),
    ])
      .then(([doc, verify]) => {
        if (!active) return;
        setPassport(doc);
        setVerification(verify);
      })
      .catch((err) => {
        if (!active) return;
        setPassport(null);
        setError(err?.message || "No verified seedling passport matches this token.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [decodedToken]);

  useEffect(() => {
    setQrLoading(true);
    const url = `${window.location.origin}/passport/${encodeURIComponent(decodedToken)}`;
    QRCode.toDataURL(url, {
      width: 180,
      margin: 1,
      color: { dark: "#0A5030", light: "#FFFFFF" },
    })
      .then((res) => setQrDataUrl(res))
      .catch(() => setQrDataUrl(null))
      .finally(() => setQrLoading(false));
  }, [decodedToken]);

  const ageDays = ageDaysFrom(passport?.sowing_date);
  const verifyStatus = verification?.status || (passport?.revoked ? "revoked" : "valid");
  const isValid = verification ? verification.valid : !passport?.revoked;

  return (
    <div className="flex min-h-screen flex-col bg-[#F7F9F7]">
      <main className="mx-auto w-full max-w-4xl flex-1 space-y-6 px-4 py-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/verify"
            className="inline-flex items-center gap-2 text-sm font-medium text-[#0A5030] hover:underline"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to QR Checker
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            {passport && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void apiClient.downloadPassportCertificatePdfBlob(decodedToken).then((b) => triggerPdfDownload(b, `passport-${decodedToken.slice(0, 12)}.pdf`))}
              >
                <FileDown className="h-4 w-4" />
                Download Certificate PDF
              </Button>
            )}
            {passport?.nursery_public_id && (
              <Link
                href={`/nurseries/${encodeURIComponent(passport.nursery_public_id)}`}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-[#0A5030] hover:underline"
              >
                <Building2 className="h-4 w-4" />
                View Nursery Profile
              </Link>
            )}
          </div>
        </div>

        {loading ? (
          <Card>
            <CardContent className="space-y-4 p-6">
              <Skeleton className="h-6 w-48" />
              <Skeleton className="h-8 w-72" />
              <Skeleton className="h-24 w-full" />
            </CardContent>
          </Card>
        ) : !passport ? (
          <Card className="border-red-200 bg-red-50/40">
            <CardContent className="flex flex-col items-center py-12 text-center">
              <AlertTriangle className="h-10 w-10 text-[#B42318]" />
              <h1 className="mt-3 text-xl font-bold text-[#17251D]">
                Unregistered or Missing Plant Passport
              </h1>
              <p className="mt-1 max-w-md text-sm text-[#64748B]">
                {error || "No seedling passport matches token"}{" "}
                <code className="font-mono text-[#17251D]">{decodedToken}</code>.
              </p>
              <Button asChild className="mt-4">
                <Link href="/verify">Scan another code</Link>
              </Button>
            </CardContent>
          </Card>
        ) : (
          <>
            <Card className={verifyStatus === "valid" ? "border-[#b9dcc2] bg-[#f2f8f3]" : "border-red-200 bg-red-50/50"}>
              <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="flex items-start gap-3">
                  {verifyStatus === "valid" ? (
                    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#0A5030]" />
                  ) : (
                    <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#B42318]" />
                  )}
                  <div>
                    <p className="text-sm font-semibold text-[#17251D]">
                      {verifyStatus === "valid"
                        ? "Cryptographic Hash Chain Verified"
                        : verifyStatus === "revoked"
                        ? "This Plant Passport Has Been Revoked"
                        : "Tamper Verification Failed"}
                    </p>
                    <p className="mt-0.5 text-xs text-[#64748B]">
                      {verifyStatus === "valid"
                        ? `Snapshot digest and ${verification?.history_entries_verified ?? 0} batch history records verified intact.`
                        : verifyStatus === "revoked"
                        ? `Revoked on ${passport.revoked_at ? new Date(passport.revoked_at).toLocaleString() : "record"}. Contact the nursery for a rotated passport.`
                        : "The stored digest does not match the recorded batch history chain."}
                    </p>
                  </div>
                </div>
                <StatusBadge
                  label={isValid ? "Valid Chain" : verifyStatus === "revoked" ? "Revoked" : "Invalid"}
                  tone={isValid ? "success" : "danger"}
                />
              </CardContent>
            </Card>

            <Card>
              <CardContent className="flex flex-col gap-5 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-6">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge label={passport.growth_stage || "active"} tone="info" />
                    <StatusBadge label={passport.grade || "Grade A"} tone="success" />
                    {passport.nursery_verified && <StatusBadge label="Verified Nursery" tone="success" />}
                  </div>
                  <h1 className="text-2xl font-bold text-[#17251D]">
                    {passport.crop}{passport.variety ? ` · ${passport.variety}` : ""}
                  </h1>
                  <div className="grid gap-1.5 text-sm text-[#64748B]">
                    <p>
                      Origin Nursery:{" "}
                      <Link
                        href={`/nurseries/${encodeURIComponent(passport.nursery_public_id)}`}
                        className="font-medium text-[#0A5030] underline"
                      >
                        {passport.nursery_name}
                      </Link>
                    </p>
                    <p>
                      Sowing Date:{" "}
                      <strong className="font-medium text-[#17251D]">
                        {passport.sowing_date || "Not recorded"}
                        {ageDays !== null ? ` (${ageDays} days old)` : ""}
                      </strong>
                    </p>
                    <p>
                      Recorded Counts:{" "}
                      <strong className="font-medium text-[#17251D]">
                        {Number(passport.plant_count || 0).toLocaleString()} current plants ·{" "}
                        {Number(passport.germinated_count || 0).toLocaleString()} germinated
                      </strong>
                    </p>
                    <p className="inline-flex items-center gap-1.5 pt-1 text-xs font-medium text-[#0A5030]">
                      <ShieldCheck className="h-4 w-4" />
                      Traceable SHA-256 passport issued {passport.issued_at ? new Date(passport.issued_at).toLocaleDateString() : ""}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 flex-col items-center rounded-[12px] border border-[#E2E8E3] bg-white p-3">
                  {qrLoading ? (
                    <Skeleton className="h-36 w-36 rounded-[8px]" />
                  ) : qrDataUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={qrDataUrl}
                      alt={`QR code for ${decodedToken}`}
                      className="h-36 w-36"
                    />
                  ) : null}
                  <span className="mt-1 max-w-[160px] truncate font-mono text-[11px] font-medium text-[#64748B]">
                    {decodedToken}
                  </span>
                </div>
              </CardContent>
            </Card>

            {passport.seed_lot && (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Package className="h-4 w-4 text-[#0A5030]" />
                    Source Seed Lot Provenance
                  </CardTitle>
                </CardHeader>
                <CardContent className="grid gap-3 text-sm sm:grid-cols-4">
                  <div>
                    <p className="text-xs text-[#64748B]">Seed Lot Number</p>
                    <p className="mt-0.5 font-medium text-[#17251D]">{passport.seed_lot.lot_number || "Not recorded"}</p>
                  </div>
                  <div>
                    <p className="text-xs text-[#64748B]">Supplier</p>
                    <p className="mt-0.5 font-medium text-[#17251D]">{passport.seed_lot.supplier || "Not recorded"}</p>
                  </div>
                  <div>
                    <p className="text-xs text-[#64748B]">Seed Lot Grade</p>
                    <p className="mt-0.5 font-medium text-[#17251D]">{passport.seed_lot.grade || "Ungraded"}</p>
                  </div>
                  <div>
                    <p className="text-xs text-[#64748B]">Tested Germination</p>
                    <p className="mt-0.5 font-medium text-[#17251D]">
                      {passport.seed_lot.germination_rate != null ? `${passport.seed_lot.germination_rate}%` : "Not recorded"}
                    </p>
                  </div>
                </CardContent>
              </Card>
            )}

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Sprout className="h-5 w-5 text-[#0A5030]" />
                  Public Growth &amp; Care Timeline
                </CardTitle>
              </CardHeader>
              <CardContent>
                {Array.isArray(passport.timeline) && passport.timeline.length > 0 ? (
                  <div className="relative space-y-4 pl-6 before:absolute before:bottom-2 before:left-2.5 before:top-2 before:w-px before:bg-[#E2E8E3]">
                    {passport.timeline.map((entry, idx) => (
                      <div key={entry.id || idx} className="relative rounded-xl border border-[#E2E8E3] bg-[#F7F9F7] p-4">
                        <span className="absolute -left-[22px] top-4 h-3 w-3 rounded-full border-2 border-white bg-[#0A5030]" aria-hidden="true" />
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#17251D]">
                            <Calendar className="h-3.5 w-3.5 text-[#0A5030]" />
                            {entry.changed_at ? new Date(entry.changed_at).toLocaleString() : "Recorded"}
                          </span>
                          <StatusBadge label={entry.growth_stage || "stage"} tone="info" />
                        </div>
                        <p className="mt-2 text-sm font-medium text-[#17251D]">{entry.event}</p>
                        <p className="mt-1 text-xs text-[#64748B]">
                          {entry.plant_count ?? 0} plants · {entry.germinated_count ?? 0} germinated
                        </p>
                        {entry.content_hash && (
                          <p className="mt-2 truncate font-mono text-[11px] text-[#64748B]">
                            SHA-256: {entry.content_hash}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-[#64748B]">No growth milestones recorded for this batch yet.</p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center justify-between gap-2 text-sm font-semibold text-[#17251D]">
                  <span>Traceability Hash Receipt &amp; Merkle Anchor</span>
                  <StatusBadge
                    label={
                      passport.anchoring?.proof_valid
                        ? "Anchored On-Chain"
                        : passport.anchoring?.anchored
                        ? "Anchor Mismatch"
                        : "Pending Anchor"
                    }
                    tone={passport.anchoring?.proof_valid ? "success" : passport.anchoring?.anchored ? "danger" : "warning"}
                  />
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-xs text-[#64748B]">
                <p className="break-all font-mono"><strong className="text-[#17251D]">Content Hash:</strong> {passport.content_hash}</p>
                <p className="break-all font-mono"><strong className="text-[#17251D]">Previous Passport Hash:</strong> {passport.previous_hash}</p>
                <p className="break-all font-mono"><strong className="text-[#17251D]">Batch History Head:</strong> {passport.head_history_hash}</p>
                {passport.anchoring?.anchored && (
                  <div className="mt-3 space-y-1.5 rounded-[10px] border border-[#b9dcc2] bg-[#f2f8f3] p-3">
                    <p className="font-semibold text-[#0A5030]">
                      Network: {passport.anchoring.network} · Block #{passport.anchoring.block_number}
                    </p>
                    <p className="break-all font-mono"><strong className="text-[#17251D]">Merkle Root:</strong> {passport.anchoring.merkle_root}</p>
                    <p className="break-all font-mono"><strong className="text-[#17251D]">Anchor Tx Hash:</strong> {passport.anchoring.tx_hash}</p>
                    {passport.anchoring.revocation_anchored && (
                      <p className="font-medium text-red-700">Revocation event permanently anchored in Merkle proof.</p>
                    )}
                    {passport.anchoring.explorer_url && (
                      <a
                        href={passport.anchoring.explorer_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-block font-semibold text-[#0A5030] underline"
                      >
                        Inspect on Block Explorer
                      </a>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </main>
    </div>
  );
}
