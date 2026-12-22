"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { AlertTriangle, FileCheck2, ShieldCheck, Upload } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { nurserySchema } from "@/features/auth/auth-page";
import { NurseryFields } from "@/features/auth/nursery-fields";
import { PhotoLinks } from "@/features/nursery/photo-picker";
import { useAuth } from "@/features/auth/auth-context";
import { apiClient, uploadFileViaBackend } from "@/lib/api-client";

export default function NurseryProfilePage() {
  const { isAuthenticated, isLoading, role, refreshProfile, user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [photos, setPhotos] = useState([]);
  const [existingPhotos, setExistingPhotos] = useState([]);
  const [docs, setDocs] = useState([]);
  const [existingDocs, setExistingDocs] = useState([]);
  const [verification, setVerification] = useState({ status: "unverified", verified: false, reason: "" });

  const { register, handleSubmit, watch, setValue, reset, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(z.object({ nursery: nurserySchema })),
    defaultValues: {
      nursery: {
        nursery_name: "", owner_name: "", registration_number: "", years_in_operation: "",
        address_line: "", village_town: "", mandal_taluk: "", district: "", state: "",
        pin_code: "", phone_number: "", whatsapp_number: "", latitude: "", longitude: "",
        nursery_type: "", categories: [], specialties: "", production_capacity: "",
        capacity_period: "month", delivery_available: false, delivery_radius_km: "",
        operating_hours: "", facilities: "", team_contacts: "",
      },
    },
  });

  useEffect(() => {
    if (isLoading) return;
    if (!isAuthenticated || role !== "nursery") { setLoading(false); return; }
    let cancelled = false;
    apiClient.getMyProfile()
      .then(profile => {
        if (cancelled) return;
        setVerification({
          status: profile.verification_status || (profile.verified ? "approved" : "unverified"),
          verified: Boolean(profile.verified),
          reason: profile.verification_reason || "",
        });
        const n = profile.nursery_details;
        if (n) {
          setExistingPhotos(n.photo_file_ids || []);
          setExistingDocs(n.document_file_ids || []);
          reset({
            nursery: {
              ...n,
              operating_hours: n.operating_hours || "",
              facilities: n.facilities || "",
              team_contacts: n.team_contacts || "",
              years_in_operation: String(n.years_in_operation),
              production_capacity: String(n.production_capacity),
              whatsapp_number: n.whatsapp_number || "",
              latitude: n.latitude == null ? "" : String(n.latitude),
              longitude: n.longitude == null ? "" : String(n.longitude),
              delivery_radius_km: n.delivery_radius_km == null ? "" : String(n.delivery_radius_km),
            },
          });
        }
      })
      .catch(e => { if (!cancelled) setError(e.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [isLoading, isAuthenticated, role, reset]);

  async function save(values) {
    setError(""); setNotice("");
    if (existingPhotos.length + photos.length > 5 || photos.some(file => !["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024)) {
      setError("Use up to five JPEG, PNG, or WebP photos, each under 10 MB.");
      return;
    }
    const allowedDocTypes = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
    if (existingDocs.length + docs.length > 5 || docs.some(file => !allowedDocTypes.includes(file.type) || file.size > 10 * 1024 * 1024)) {
      setError("Use up to five verification documents (PDF, JPEG, PNG, or WebP), each under 10 MB.");
      return;
    }
    try {
      const nursery = {
        ...values.nursery,
        delivery_radius_km: values.nursery.delivery_available ? values.nursery.delivery_radius_km : null,
        photo_file_ids: [...existingPhotos],
        document_file_ids: [...existingDocs],
      };
      await apiClient.updateMyProfile({ nursery_details: nursery });
      for (const photo of photos) {
        const uploaded = await uploadFileViaBackend("nursery-images", photo);
        nursery.photo_file_ids.push(uploaded.file_id);
        await apiClient.updateMyProfile({ nursery_details: nursery });
        setExistingPhotos([...nursery.photo_file_ids]);
      }
      for (const doc of docs) {
        const uploaded = await uploadFileViaBackend("agriculture-documents", doc);
        nursery.document_file_ids.push(uploaded.file_id);
        await apiClient.updateMyProfile({ nursery_details: nursery });
        setExistingDocs([...nursery.document_file_ids]);
      }
      setPhotos([]);
      setDocs([]);
      await refreshProfile();
      if (nursery.document_file_ids.length > 0 && !verification.verified) {
        setVerification(v => ({ ...v, status: "pending", reason: "" }));
      }
      setNotice("Nursery profile & verification details saved.");
    } catch (e) {
      setError(`${e.message || "Could not save your profile."} Some changes or files may already have been saved.`);
    }
  }

  if (isLoading || loading) return <p>Loading nursery profile…</p>;
  if (!isAuthenticated || role !== "nursery") return <div className="rounded-xl border bg-white p-6"><h1 className="text-xl font-bold">Nursery owner sign-in required</h1><Link href="/login" className="mt-3 inline-block text-sm text-[#0A5030]">Sign in →</Link></div>;

  const vStatus = user?.verification_status || verification.status;
  const vVerified = user?.verified ?? verification.verified;
  const vReason = user?.verification_reason || verification.reason;

  return (
    <div className="space-y-5">
      <PageHeader title="Nursery profile & verification" description="Update your nursery’s business, registration, location, and verification documents." breadcrumbs={[{ label: "Nursery", href: "/nursery-management" }, { label: "Profile" }]}/>

      <div className={`flex flex-wrap items-start justify-between gap-3 rounded-xl border p-4 text-sm ${vVerified ? "border-[#b9dcc2] bg-[#f2f8f3] text-[#0A5030]" : vStatus === "rejected" ? "border-red-200 bg-red-50 text-red-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
        <div className="flex items-start gap-2.5">
          {vVerified ? <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0"/> : <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0"/>}
          <div>
            <p className="font-semibold">
              Verification status: <span className="capitalize">{vStatus}</span>{vVerified ? " (Verified badge active on listings & public profile)" : ""}
            </p>
            {vStatus === "rejected" && vReason && <p className="mt-1 text-xs">Admin reason: {vReason}</p>}
            {vStatus === "pending" && <p className="mt-1 text-xs">Your registration number and uploaded documents are queued for super_admin review.</p>}
            {vStatus === "unverified" && <p className="mt-1 text-xs">Upload your nursery registration certificate below to request verification.</p>}
          </div>
        </div>
      </div>

      {error && <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {notice && <div role="status" className="rounded-lg bg-[#edf7ed] p-3 text-sm text-[#155b31]">{notice}</div>}

      <form className="auth-form max-w-3xl rounded-xl border bg-white p-5 space-y-5" onSubmit={handleSubmit(save)}>
        {existingPhotos.length > 0 && (
          <div className="space-y-2 rounded-lg border border-[#DCEEE3] bg-[#F7FBF7] p-3">
            <PhotoLinks ids={existingPhotos}/>
            <div className="flex flex-wrap gap-2">
              {existingPhotos.map((fid, idx) => (
                <button
                  key={fid}
                  type="button"
                  onClick={() => setExistingPhotos((cur) => cur.filter((id) => id !== fid))}
                  className="rounded border border-red-200 bg-white px-2 py-0.5 text-[11px] font-medium text-red-700 hover:bg-red-50"
                >
                  Remove photo {idx + 1}
                </button>
              ))}
            </div>
          </div>
        )}
        <NurseryFields register={register} errors={errors} delivery={watch("nursery.delivery_available")} setValue={setValue} setPhotos={setPhotos} description="Changes are saved to your nursery profile."/>

        <section className="rounded-xl border border-[#DCEEE3] bg-[#F7FBF7] p-4 space-y-3">
          <div className="flex items-center gap-2 font-semibold text-sm text-[#0A5030]">
            <FileCheck2 size={18}/>
            Registration &amp; License Documents (agriculture-documents)
          </div>
          <p className="text-xs text-[#53685b]">Upload nursery registration certificates or license scans (PDF, JPEG, PNG, or WebP, max 5 files). An administrator reviews these alongside your registration number.</p>
          {existingDocs.length > 0 && (
            <div className="space-y-2">
              <PhotoLinks ids={existingDocs}/>
              <div className="flex flex-wrap gap-2">
                {existingDocs.map((fid, idx) => (
                  <button
                    key={fid}
                    type="button"
                    onClick={() => setExistingDocs((cur) => cur.filter((id) => id !== fid))}
                    className="rounded border border-red-200 bg-white px-2 py-0.5 text-[11px] font-medium text-red-700 hover:bg-red-50"
                  >
                    Remove doc {idx + 1}
                  </button>
                ))}
              </div>
            </div>
          )}
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#b9dcc2] bg-white px-3 py-2 text-xs font-medium text-[#0A5030] hover:bg-[#edf7ed]">
            <Upload size={14}/>
            Select verification files
            <input
              type="file"
              multiple
              accept="application/pdf,image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => setDocs(Array.from(e.target.files || []))}
            />
          </label>
          {docs.length > 0 && <p className="text-xs text-[#0A5030]">{docs.length} new document(s) ready to upload on save.</p>}
        </section>

        <div className="mt-5">
          <Button type="submit" disabled={isSubmitting}>{isSubmitting ? "Saving…" : "Save profile"}</Button>
        </div>
      </form>
    </div>
  );
}
