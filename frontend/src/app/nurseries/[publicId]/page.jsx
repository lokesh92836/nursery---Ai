"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import { ArrowLeft, Building2, Check, Copy, MapPin, MessageSquareReply, ShieldCheck, Sprout, Star, Truck } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/shared/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/features/auth/auth-context";
import { apiClient } from "@/lib/api-client";
import { formatNumber } from "@/lib/utils";

export default function PublicNurseryProfilePage({ params }) {
  const { publicId } = use(params);
  const { isAuthenticated, role, uid } = useAuth();
  const [isOwnProfile, setIsOwnProfile] = useState(false);
  const [nursery, setNursery] = useState(null);
  const [reviewsData, setReviewsData] = useState({ reviews: [], average_rating: null, review_count: 0 });
  const [replyText, setReplyText] = useState({});
  const [replyBusy, setReplyBusy] = useState("");
  const [reviewError, setReviewError] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [qrUrl, setQrUrl] = useState(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    Promise.all([
      apiClient.getPublicNursery(publicId),
      apiClient.getPublicNurseryReviews(publicId).catch(() => ({ reviews: [], average_rating: null, review_count: 0 })),
    ])
      .then(([data, revs]) => {
        if (!active) return;
        setNursery(data);
        setReviewsData(revs || { reviews: [], average_rating: null, review_count: 0 });
      })
      .catch((err) => { if (active) setError(err?.message || "Nursery profile not found."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [publicId]);

  useEffect(() => {
    let active = true;
    if (!uid || !publicId || !window.crypto?.subtle) {
      setIsOwnProfile(false);
      return;
    }
    window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(uid))
      .then((buf) => {
        if (!active) return;
        const hex = Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
        setIsOwnProfile(hex === publicId);
      })
      .catch(() => { if (active) setIsOwnProfile(false); });
    return () => { active = false; };
  }, [uid, publicId]);

  useEffect(() => {
    const shareUrl = `${window.location.origin}/nurseries/${encodeURIComponent(publicId)}`;
    QRCode.toDataURL(shareUrl, { width: 170, margin: 1, color: { dark: "#0A5030", light: "#FFFFFF" } })
      .then(setQrUrl)
      .catch(() => setQrUrl(null));
  }, [publicId]);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  async function postReply(reviewId) {
    const text = (replyText[reviewId] || "").trim();
    if (!text) return;
    setReplyBusy(reviewId);
    setReviewError("");
    try {
      const updated = await apiClient.replyToReview(reviewId, text);
      setReviewsData(old => ({
        ...old,
        reviews: old.reviews.map(r => r.id === reviewId ? updated : r),
      }));
    } catch (err) {
      setReviewError(err?.message || "Could not post reply.");
    } finally {
      setReplyBusy("");
    }
  }

  const avgRating = nursery?.average_rating ?? reviewsData.average_rating;
  const revCount = nursery?.review_count ?? reviewsData.review_count ?? 0;

  return (
    <div className="min-h-screen bg-[#F7F9F7] px-4 py-8">
      <main className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href="/nurseries" className="inline-flex items-center gap-2 text-sm font-medium text-[#0A5030] hover:underline">
            <ArrowLeft className="h-4 w-4" />
            All Nurseries
          </Link>
          <Link href="/marketplace" className="text-sm font-medium text-[#0A5030] hover:underline">
            Browse Marketplace →
          </Link>
        </div>

        {loading ? (
          <Card>
            <CardContent className="space-y-4 p-6">
              <Skeleton className="h-8 w-64" />
              <Skeleton className="h-24 w-full" />
            </CardContent>
          </Card>
        ) : !nursery ? (
          <Card className="border-red-200 bg-red-50/40">
            <CardContent className="p-8 text-center">
              <Building2 className="mx-auto h-9 w-9 text-[#B42318]" />
              <h1 className="mt-3 text-xl font-bold text-[#17251D]">Nursery profile not found</h1>
              <p className="mt-1 text-sm text-[#64748B]">{error}</p>
            </CardContent>
          </Card>
        ) : (
          <>
            <Card>
              <CardContent className="flex flex-col gap-6 p-5 sm:flex-row sm:items-start sm:justify-between sm:p-6">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {nursery.verified ? (
                      <StatusBadge label="Verified Nursery" tone="success" />
                    ) : (
                      <StatusBadge label="Registered Nursery" tone="info" />
                    )}
                    {nursery.nursery_type && <StatusBadge label={nursery.nursery_type} tone="neutral" />}
                    {avgRating != null && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                        <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" />
                        {avgRating} ({revCount} review{revCount === 1 ? "" : "s"})
                      </span>
                    )}
                    {nursery.delivery_available && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#DCEEE3] bg-[#F2F8F3] px-2.5 py-0.5 text-xs font-medium text-[#0A5030]">
                        <Truck className="h-3.5 w-3.5" />
                        Delivery available
                      </span>
                    )}
                  </div>
                  <h1 className="text-2xl font-bold text-[#17251D]">{nursery.name}</h1>
                  {nursery.location && (
                    <p className="flex items-center gap-1.5 text-sm text-[#64748B]">
                      <MapPin className="h-4 w-4 text-[#0A5030]" />
                      {nursery.location}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2 pt-1">
                    {(nursery.categories || []).map((category) => (
                      <span key={category} className="rounded-full border border-[#E2E8E3] bg-[#F7F9F7] px-2.5 py-1 text-xs font-medium text-[#17251D]">
                        {category}
                      </span>
                    ))}
                  </div>
                  <div className="grid gap-3 pt-2 text-sm sm:grid-cols-2">
                    <div>
                      <p className="text-xs text-[#64748B]">Facilities</p>
                      <p className="font-medium text-[#17251D]">{nursery.facilities || "Not specified"}</p>
                    </div>
                    <div>
                      <p className="text-xs text-[#64748B]">Specialties</p>
                      <p className="font-medium text-[#17251D]">{nursery.specialties || "Not specified"}</p>
                    </div>
                    <div>
                      <p className="text-xs text-[#64748B]">Reported Capacity</p>
                      <p className="font-medium text-[#17251D]">
                        {nursery.production_capacity != null ? `${formatNumber(nursery.production_capacity)} / ${nursery.capacity_period || "period"}` : "Not reported"}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-[#64748B]">Experience</p>
                      <p className="font-medium text-[#17251D]">
                        {nursery.years_in_operation != null ? `${nursery.years_in_operation} years` : "Not reported"}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 flex-col items-center gap-2 rounded-xl border border-[#E2E8E3] bg-white p-4">
                  {qrUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={qrUrl} alt={`QR code for ${nursery.name}`} className="h-36 w-36" />
                  ) : (
                    <Skeleton className="h-36 w-36" />
                  )}
                  <button
                    type="button"
                    onClick={() => void copyLink()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5CE] px-3 py-1.5 text-xs font-medium text-[#0A5030] hover:bg-[#F2F8F3]"
                  >
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? "Link copied" : "Copy share link"}
                  </button>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Sprout className="h-5 w-5 text-[#0A5030]" />
                  Active Seedling Listings ({nursery.listing_count})
                </CardTitle>
              </CardHeader>
              <CardContent>
                {Array.isArray(nursery.listings) && nursery.listings.length > 0 ? (
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {nursery.listings.map((item) => (
                      <article key={item.id} className="rounded-xl border border-[#E2E8E3] bg-[#F7F9F7] p-4">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h3 className="font-semibold text-[#17251D]">{item.crop}</h3>
                            <p className="text-xs text-[#64748B]">{item.variety || "Standard variety"}</p>
                          </div>
                          <StatusBadge label={item.growth_stage} tone={item.growth_stage === "ready" ? "success" : "info"} />
                        </div>
                        <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                          <div>
                            <dt className="text-[#64748B]">Plants available</dt>
                            <dd className="font-semibold text-[#17251D]">{formatNumber(item.plant_count)}</dd>
                          </div>
                          <div>
                            <dt className="text-[#64748B]">Price / plant</dt>
                            <dd className="font-semibold text-[#0A5030]">₹{item.price_per_plant}</dd>
                          </div>
                        </dl>
                        <Link
                          href={`/marketplace?search=${encodeURIComponent(item.crop || "")}`}
                          className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-[#0A5030] underline"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          Order on Marketplace →
                        </Link>
                      </article>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-[#64748B]">This nursery currently has no active published seedling listings.</p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Star className="h-5 w-5 text-amber-500" />
                  Farmer Reviews ({revCount})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {reviewError && <p role="alert" className="rounded bg-red-50 p-2 text-xs text-red-800">{reviewError}</p>}
                {reviewsData.reviews?.length ? reviewsData.reviews.map((rev) => (
                  <article key={rev.id} className="rounded-xl border border-[#E2E8E3] bg-[#F7F9F7] p-4 text-sm space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <strong className="text-[#17251D]">{rev.reviewer_name}</strong>
                        {rev.crop && <span className="ml-2 text-xs text-[#64748B]">({rev.crop})</span>}
                      </div>
                      <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold text-amber-700">
                        <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" />
                        {rev.rating} / 5
                      </span>
                    </div>
                    {rev.comment && <p className="text-[#17251D]">{rev.comment}</p>}
                    <p className="text-[11px] text-[#64748B]">{rev.created_at ? new Date(rev.created_at).toLocaleDateString("en-IN") : ""}</p>
                    {rev.reply ? (
                      <div className="rounded-lg border border-[#DCEEE3] bg-white p-3 text-xs">
                        <p className="font-semibold text-[#0A5030]">Nursery reply</p>
                        <p className="mt-1 text-[#17251D]">{rev.reply}</p>
                      </div>
                    ) : isAuthenticated && role === "nursery" && isOwnProfile && (
                      <div className="flex gap-2 pt-1">
                        <input
                          className="min-w-0 flex-1 rounded-lg border bg-white px-2.5 py-1.5 text-xs"
                          placeholder="Post one public nursery reply..."
                          maxLength={1000}
                          value={replyText[rev.id] || ""}
                          onChange={(e) => setReplyText(old => ({ ...old, [rev.id]: e.target.value }))}
                        />
                        <button
                          type="button"
                          disabled={replyBusy === rev.id || !(replyText[rev.id] || "").trim()}
                          onClick={() => void postReply(rev.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#0A5030] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                        >
                          <MessageSquareReply className="h-3.5 w-3.5" />
                          Reply
                        </button>
                      </div>
                    )}
                  </article>
                )) : <p className="text-sm text-[#64748B]">No delivered order reviews yet.</p>}
              </CardContent>
            </Card>
          </>
        )}
      </main>
    </div>
  );
}
