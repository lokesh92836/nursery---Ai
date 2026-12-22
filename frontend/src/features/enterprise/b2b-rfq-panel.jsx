"use client";
import { useEffect, useState } from "react";
import { Briefcase, Award } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/shared/status-badge";
import { useAuth } from "@/features/auth/auth-context";
import { apiClient } from "@/lib/api-client";

export function B2bRfqPanel() {
  const { isAuthenticated, role, user } = useAuth();
  const [rfqs, setRfqs] = useState([]);
  const [crop, setCrop] = useState("Mango");
  const [qty, setQty] = useState("1000");
  const [district, setDistrict] = useState("Rangareddy");
  const [buyerType, setBuyerType] = useState("fpo");
  const [bidPrice, setBidPrice] = useState({});
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const refreshRfqs = () => {
    if (!isAuthenticated) return;
    apiClient.listB2bRfqs().then((r) => setRfqs(Array.isArray(r) ? r : [])).catch(() => {});
  };
  useEffect(() => {
    if (!isAuthenticated) return;
    let active = true;
    apiClient.listB2bRfqs().then((r) => { if (active) setRfqs(Array.isArray(r) ? r : []); }).catch(() => {});
    return () => { active = false; };
  }, [isAuthenticated]);

  const postRfq = async (e) => {
    e.preventDefault();
    setErr(""); setMsg("");
    try {
      await apiClient.createB2bRfq({
        buyer_type: buyerType,
        crop: crop.trim(),
        quantity: Number(qty) || 500,
        delivery_district: district.trim() || "District",
        staggered_dispatches: 2,
      });
      setMsg("B2B bulk wholesale RFQ published for nursery bidding.");
      refreshRfqs();
    } catch (ex) {
      setErr(ex?.message || "Could not post RFQ.");
    }
  };

  const bidOnRfq = async (rfqId) => {
    const unit = Number(bidPrice[rfqId] || 15);
    setErr(""); setMsg("");
    try {
      await apiClient.submitRfqBid(rfqId, { unit_price: unit, tier_discount_pct: 5, gst_rate_pct: 0, dispatch_schedule: "2 staggered hardened lots" });
      setMsg("Wholesale quote submitted with 5% bulk tier discount.");
      refreshRfqs();
    } catch (ex) {
      setErr(ex?.message || "Could not submit bid.");
    }
  };

  const award = async (rfqId, bidId) => {
    setErr(""); setMsg("");
    try {
      await apiClient.awardB2bRfq(rfqId, bidId);
      setMsg("Winning nursery quotation awarded cleanly.");
      refreshRfqs();
    } catch (ex) {
      setErr(ex?.message || "Could not award quote.");
    }
  };

  if (!isAuthenticated) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Briefcase className="h-4 w-4 text-[#0A5030]" />
          B2B Horticultural Wholesale &amp; Institutional RFQ Bidding (MOQ 500+)
        </CardTitle>
        <CardDescription>
          Orchards, FPOs, landscape dealers &amp; institutions post staggered bulk RFQs; verified nurseries submit volume tier quotes.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {err && <p className="rounded bg-red-50 p-2 text-xs text-red-800">{err}</p>}
        {msg && <p className="rounded bg-[#f2f8f3] p-2 text-xs text-[#0A5030]">{msg}</p>}

        {role !== "nursery" && (
          <form onSubmit={postRfq} className="grid gap-2 sm:grid-cols-5">
            <select className="h-9 rounded-lg border px-2 text-xs" value={buyerType} onChange={(e) => setBuyerType(e.target.value)}>
              <option value="fpo">FPO / Co-op</option>
              <option value="orchard">Commercial Orchard</option>
              <option value="dealer">Agro Dealer</option>
              <option value="agri_institution">Agri Institution</option>
            </select>
            <Input className="h-9 text-xs" value={crop} onChange={(e) => setCrop(e.target.value)} placeholder="Crop" required />
            <Input className="h-9 text-xs" type="number" min="500" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="Qty >=500" required />
            <Input className="h-9 text-xs" value={district} onChange={(e) => setDistrict(e.target.value)} placeholder="District" required />
            <Button type="submit" size="sm">Post B2B RFQ</Button>
          </form>
        )}

        <div className="space-y-2.5">
          {rfqs.length === 0 ? (
            <p className="text-xs text-[#64748B]">No bulk B2B RFQs posted yet.</p>
          ) : (
            rfqs.map((r) => (
              <div key={r.id} className="rounded-lg border border-[#E2E8E3] p-3 text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-[#17251D]">{r.id} · {r.crop} ({Number(r.quantity).toLocaleString()} plants) · {r.delivery_district}</strong>
                  <StatusBadge label={r.status} tone={r.status === "awarded" ? "success" : "info"} />
                </div>
                {r.bids?.length > 0 && (
                  <div className="space-y-1 bg-[#F7F9F7] p-2 rounded">
                    {r.bids.map((b) => (
                      <div key={b.bid_id} className="flex flex-wrap items-center justify-between gap-2">
                        <span>{b.nursery_name}: ₹{b.unit_price}/plant · Total ₹{b.total_with_gst.toLocaleString()} ({b.dispatch_schedule})</span>
                        {r.status === "open" && r.buyer_uid === user?.uid && (
                          <Button size="sm" variant="outline" onClick={() => void award(r.id, b.bid_id)}>
                            <Award className="h-3.5 w-3.5" /> Award Bid
                          </Button>
                        )}
                        {r.awarded_bid_id === b.bid_id && <StatusBadge label="Awarded" tone="success" />}
                      </div>
                    ))}
                  </div>
                )}
                {role === "nursery" && r.status === "open" && (
                  <div className="flex items-center gap-2">
                    <Input className="h-8 w-28 text-xs" type="number" step="0.5" min="1" placeholder="₹ / plant" value={bidPrice[r.id] || ""} onChange={(e) => setBidPrice((p) => ({ ...p, [r.id]: e.target.value }))} />
                    <Button size="sm" onClick={() => void bidOnRfq(r.id)}>Submit Wholesale Quote</Button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </CardContent>
    </Card>
  );
}
