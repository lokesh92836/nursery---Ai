"use client";
import { useEffect, useState } from "react";
import { Building2, ArrowLeftRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/shared/status-badge";
import { apiClient } from "@/lib/api-client";

export function MultiBranchOrgPanel({ sheds = [], batches = [], onStockChanged }) {
  const [orgs, setOrgs] = useState([]);
  const [orgName, setOrgName] = useState("");
  const [district, setDistrict] = useState("");
  const [fromBatchId, setFromBatchId] = useState("");
  const [toShedId, setToShedId] = useState("");
  const [toSection, setToSection] = useState("");
  const [qty, setQty] = useState("100");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const loadOrgs = () => {
    apiClient.listMyOrganizations().then((res) => setOrgs(Array.isArray(res) ? res : [])).catch(() => {});
  };
  useEffect(() => { loadOrgs(); }, []);

  const liveBatches = batches.filter((b) => !b.is_sample && b.status === "active" && b.plant_count > 0);
  const liveSheds = sheds.filter((s) => !s.is_sample);

  const createOrg = async (e) => {
    e.preventDefault();
    if (!orgName.trim()) return;
    setErr(""); setMsg("");
    try {
      await apiClient.createOrganization({ name: orgName.trim(), district: district.trim() });
      setOrgName("");
      setMsg("Nursery organization & primary branch created.");
      loadOrgs();
    } catch (ex) {
      setErr(ex?.message || "Could not create organization.");
    }
  };

  const transfer = async (e) => {
    e.preventDefault();
    if (!orgs[0]?.id || !fromBatchId || !toShedId || !toSection) return;
    setErr(""); setMsg("");
    try {
      const res = await apiClient.transferOrganizationStock(orgs[0].id, {
        from_batch_id: fromBatchId,
        to_shed_id: toShedId,
        to_section: toSection,
        quantity: Number(qty) || 100,
      });
      setMsg(`Transferred ${res.transferred} plants cleanly into new branch batch.`);
      await onStockChanged?.();
      loadOrgs();
    } catch (ex) {
      setErr(ex?.message || "Stock transfer failed.");
    }
  };

  const targetShed = liveSheds.find((s) => s.id === toShedId);

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Building2 className="h-4 w-4 text-[#0A5030]" />
              Multi-Branch Organization &amp; Inter-Branch Transfers
            </CardTitle>
            <CardDescription>Group nursery branches under an organization and shift trays transactionally across spaces.</CardDescription>
          </div>
          {orgs[0] && <StatusBadge label={`${orgs[0].consolidated_kpis?.active_plants || 0} org plants`} tone="success" />}
        </div>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {err && <p className="rounded bg-red-50 p-2 text-xs text-red-800">{err}</p>}
        {msg && <p className="rounded bg-[#f2f8f3] p-2 text-xs text-[#0A5030]">{msg}</p>}

        {orgs.length === 0 ? (
          <form onSubmit={createOrg} className="flex flex-wrap gap-2">
            <Input className="max-w-xs" value={orgName} onChange={(e) => setOrgName(e.target.value)} placeholder="Organization / Franchise name" required />
            <Input className="max-w-[180px]" value={district} onChange={(e) => setDistrict(e.target.value)} placeholder="District" />
            <Button type="submit" size="sm">Initialize Org Hub</Button>
          </form>
        ) : (
          <form onSubmit={transfer} className="grid gap-2 sm:grid-cols-5 sm:items-end">
            <select className="h-9 rounded-lg border px-2 text-xs" value={fromBatchId} onChange={(e) => setFromBatchId(e.target.value)} required>
              <option value="">Source batch</option>
              {liveBatches.map((b) => <option key={b.id} value={b.id}>{b.crop} ({b.plant_count} available)</option>)}
            </select>
            <select className="h-9 rounded-lg border px-2 text-xs" value={toShedId} onChange={(e) => { setToShedId(e.target.value); setToSection(""); }} required>
              <option value="">Target space</option>
              {liveSheds.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <select className="h-9 rounded-lg border px-2 text-xs" value={toSection} onChange={(e) => setToSection(e.target.value)} required>
              <option value="">Section</option>
              {(targetShed?.sections || []).map((sec) => <option key={sec} value={sec}>{sec}</option>)}
            </select>
            <Input className="h-9 text-xs" type="number" min="1" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="Plants" />
            <Button type="submit" size="sm"><ArrowLeftRight className="h-3.5 w-3.5" /> Transfer</Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
