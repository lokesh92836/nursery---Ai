"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Bell, Camera, Check, CheckCircle2, Eye, EyeOff, Languages, Loader2, Lock, LogOut,
  Mail, Phone, ShieldCheck, Sprout, Trash2, UserRound, Wifi, X, AlertCircle, BadgeCheck,
} from "lucide-react";
import { apiClient, uploadFileViaBackend } from "@/lib/api-client";
import { useAuth } from "@/features/auth/auth-context";
import { LANGUAGE_OPTIONS as languages } from "@/features/i18n/extra-languages";
import { useLanguage } from "@/features/i18n/language-context";
import { useLowBandwidth } from "@/features/settings/low-bandwidth";
import { disableWebPushDevice, enableWebPushDevice, getSavedPushDeviceId, pushSupported } from "@/features/notifications/fcm-client";
import { ROLE_LABELS } from "@/lib/permissions";
import { PageHeader } from "@/components/shared/page-header";

/* ---------- design tokens ---------- */
const input =
  "mt-2 w-full rounded-xl border border-[#d9e3da] bg-[#fbfdfb] px-3.5 py-3 text-sm text-[#16281d] placeholder:text-slate-400 outline-none transition focus:border-[#1f7a4a] focus:bg-white focus:ring-4 focus:ring-[#1f7a4a]/10 disabled:opacity-60";
const primaryBtn =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-[#145c36] px-5 py-3 text-sm font-semibold text-white shadow-[0_8px_20px_-8px_rgba(20,92,54,0.7)] transition hover:bg-[#0d4a2a] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#1f7a4a]/30 disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none";
const ghostBtn =
  "inline-flex items-center gap-2 rounded-xl border border-[#d9e3da] bg-white px-4 py-2.5 text-sm font-medium text-[#1c3d28] transition hover:bg-[#f3f8f4] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#1f7a4a]/20 disabled:opacity-50";

const defaults = { orders: true, planting: true, seeds: true, spaces: true, issues: true };
const choices = [
  ["orders", "Marketplace orders", "New orders, payments and delivery updates."],
  ["planting", "Planting and batches", "Sowing dates, batch stages and ready-to-sell reminders."],
  ["seeds", "Seed stock and expiry", "Low stock and seeds nearing their expiry date."],
  ["spaces", "Polyhouses and growing spaces", "Capacity, maintenance and space availability."],
  ["issues", "Nursery issues", "Disease reports and problems that need your attention."],
];

const sections = [["profile", "Profile", UserRound], ["security", "Security", ShieldCheck], ["alerts", "Alerts", Bell], ["data", "Data & offline", Wifi]];

/* ---------- small building blocks ---------- */
function Card({ id, icon: Icon, title, description, children }) {
  return (
    <section id={id} className="scroll-mt-24 overflow-hidden rounded-2xl border border-[#e1e9e2] bg-white shadow-[0_1px_2px_rgba(16,40,26,0.04),0_12px_32px_-20px_rgba(16,40,26,0.25)]">
      <header className="flex items-start gap-3.5 border-b border-[#edf2ee] bg-[#fcfefc] px-5 py-5 sm:px-7 sm:py-6">
        <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#e8f3ea] text-[#145c36]"><Icon size={19} /></span>
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-[#14301f]">{title}</h2>
          <p className="mt-1 text-sm leading-6 text-slate-500">{description}</p>
        </div>
      </header>
      <div className="px-5 py-6 sm:px-7">{children}</div>
    </section>
  );
}

function Field({ label, hint, icon: Icon, children }) {
  return (
    <label className="block text-sm font-medium text-[#23392b]">
      <span className="flex items-center gap-1.5">{Icon && <Icon size={14} className="text-[#5f8a6c]" />}{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-xs font-normal text-slate-500">{hint}</span>}
    </label>
  );
}

function PasswordInput({ value, onChange, autoComplete, minLength, placeholder }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input required type={show ? "text" : "password"} autoComplete={autoComplete} minLength={minLength} maxLength="128" placeholder={placeholder} className={`${input} pr-11`} value={value} onChange={onChange} />
      <button type="button" onClick={() => setShow(s => !s)} aria-label={show ? "Hide password" : "Show password"} className="absolute right-2.5 top-[1.15rem] rounded-md p-1 text-slate-400 hover:text-[#145c36] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1f7a4a]/40">
        {show ? <EyeOff size={17} /> : <Eye size={17} />}
      </button>
    </div>
  );
}

function Toggle({ checked, onChange, label, description }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 rounded-xl px-3 py-4 transition hover:bg-[#f3f8f4]">
      <span className="min-w-0">
        <span className="block text-sm font-medium text-[#1c3d28]">{label}</span>
        <span className="mt-0.5 block text-xs leading-5 text-slate-500">{description}</span>
      </span>
      <span className="relative inline-flex shrink-0">
        <input type="checkbox" role="switch" className="peer sr-only" checked={checked} onChange={onChange} />
        <span className="h-6 w-11 rounded-full bg-slate-300 transition peer-checked:bg-[#145c36] peer-focus-visible:ring-4 peer-focus-visible:ring-[#1f7a4a]/25" />
        <span className="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition peer-checked:translate-x-5" />
      </span>
    </label>
  );
}

function Strength({ password }) {
  const score = useMemo(() => {
    let s = 0;
    if (password.length >= 8) s++;
    if (/[a-z]/.test(password) && /[A-Z]/.test(password)) s++;
    if (/\d/.test(password)) s++;
    if (/[^A-Za-z0-9]/.test(password) || password.length >= 14) s++;
    return s;
  }, [password]);
  if (!password) return null;
  const labels = ["Too short", "Weak", "Fair", "Good", "Strong"];
  const colors = ["bg-red-400", "bg-red-400", "bg-amber-400", "bg-lime-500", "bg-green-600"];
  return (
    <div className="mt-2.5" aria-live="polite">
      <div className="flex gap-1.5">{[1, 2, 3, 4].map(i => <span key={i} className={`h-1.5 flex-1 rounded-full transition-colors ${i <= score ? colors[score] : "bg-slate-200"}`} />)}</div>
      <p className="mt-1.5 text-xs text-slate-500">Password strength: <span className="font-medium text-[#1c3d28]">{labels[score]}</span></p>
    </div>
  );
}

function Toast({ type, message, onClose }) {
  if (!message) return null;
  const isError = type === "error";
  const Icon = isError ? AlertCircle : CheckCircle2;
  return (
    <div role={isError ? "alert" : "status"} className={`fixed right-4 top-4 z-50 flex max-w-sm items-start gap-3 rounded-xl border px-4 py-3.5 text-sm shadow-[0_16px_40px_-16px_rgba(0,0,0,0.35)] backdrop-blur ${isError ? "border-red-200 bg-red-50/95 text-red-800" : "border-green-200 bg-white/95 text-[#14301f]"}`}>
      <Icon size={18} className={`mt-0.5 shrink-0 ${isError ? "text-red-600" : "text-green-700"}`} />
      <p className="flex-1 leading-5">{message}</p>
      <button type="button" onClick={onClose} aria-label="Dismiss message" className="rounded p-0.5 text-slate-400 hover:text-slate-700"><X size={15} /></button>
    </div>
  );
}

const Spinner = () => <Loader2 size={16} className="animate-spin" />;

/* ---------- page ---------- */
export default function SettingsPage() {
  const router = useRouter();
  const { isAuthenticated, isLoading, user, role, email, logout, refreshProfile } = useAuth();
  const { language, setLanguage } = useLanguage();
  const { lowBandwidth, setLowBandwidth } = useLowBandwidth();
  const [profile, setProfile] = useState({ display_name: "", phone_number: "", preferred_language: "en" });
  const [saved, setSaved] = useState({ profile: null, prefs: null });
  const [preferences, setPreferences] = useState(defaults);
  const [pushDevices, setPushDevices] = useState([]);
  const [pushDeviceId, setPushDeviceId] = useState(null);
  const [photoUrl, setPhotoUrl] = useState("");
  const [photoError, setPhotoError] = useState("");
  const [emailForm, setEmailForm] = useState({ new_email: "", current_password: "" });
  const [passwordForm, setPasswordForm] = useState({ current_password: "", new_password: "", confirm: "" });
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [active, setActive] = useState("profile");

  useEffect(() => {
    if (!user) return;
    const p = { display_name: user.display_name || "", phone_number: user.phone_number || "", preferred_language: user.preferred_language || "en" };
    const n = { ...defaults, ...user.notification_preferences };
    setProfile(p); setPreferences(n); setSaved({ profile: p, prefs: n });
  }, [user]);

  useEffect(() => {
    setPushDeviceId(getSavedPushDeviceId());
    if (!isAuthenticated) return;
    let active = true;
    apiClient.listDevices().then(list => { if (active) setPushDevices(list); }).catch(() => {});
    return () => { active = false; };
  }, [isAuthenticated]);

  useEffect(() => {
    let alive = true;
    let timer;
    setPhotoUrl(""); setPhotoError("");
    if (isAuthenticated && user?.photo_file_id) {
      const loadPhoto = async () => {
        try {
          const result = await apiClient.getDownloadUrl(user.photo_file_id);
          if (!alive) return;
          setPhotoUrl(result.signed_url); setPhotoError("");
          timer = setTimeout(loadPhoto, Math.max(30000, ((result.expires_in_seconds || 300) - 60) * 1000));
        } catch (err) {
          if (alive) { setPhotoUrl(""); setPhotoError(`Photo could not be loaded: ${err.message}`); }
        }
      };
      void loadPhoto();
    }
    return () => { alive = false; clearTimeout(timer); };
  }, [isAuthenticated, user?.photo_file_id]);

  useEffect(() => {
    if (!notice && !error) return;
    const t = setTimeout(() => { setNotice(""); setError(""); }, 5000);
    return () => clearTimeout(t);
  }, [notice, error]);

  useEffect(() => { setProfile(current => current.preferred_language === language ? current : { ...current, preferred_language: language }); }, [language]);

  const profileDirty = saved.profile && JSON.stringify(profile) !== JSON.stringify(saved.profile);
  const prefsDirty = saved.prefs && JSON.stringify(preferences) !== JSON.stringify(saved.prefs);
  const passwordMismatch = passwordForm.confirm && passwordForm.new_password !== passwordForm.confirm;
  const initials = (profile.display_name || email || "?").trim().split(/\s+/).map(w => w[0]).slice(0, 2).join("").toUpperCase();

  async function run(id, action) {
    setBusy(id); setError(""); setNotice("");
    try { await action(); } catch (err) { setError(err.message || "Unable to save. Please try again."); } finally { setBusy(""); }
  }
  async function saveProfile(e) {
    e.preventDefault();
    if (!profile.display_name.trim()) {
      setError("Enter your full name.");
      return;
    }
    await run("profile", async () => {
      await apiClient.updateMyProfile({ display_name: profile.display_name.trim(), phone_number: profile.phone_number.trim() || null, preferred_language: profile.preferred_language });
      await refreshProfile(); setNotice("Profile saved.");
      if (profile.preferred_language !== language) {
        setLanguage(profile.preferred_language);
      }
    });
  }
  async function savePreferences(e) {
    e.preventDefault();
    await run("alerts", async () => { await apiClient.updateMyProfile({ notification_preferences: preferences }); await refreshProfile(); setNotice("Alert preferences saved."); });
  }
  async function togglePush(enabled) {
    await run("push", async () => {
      if (enabled) {
        const device = await enableWebPushDevice();
        setPushDeviceId(device.id);
        setPushDevices(await apiClient.listDevices());
        setNotice("Push notifications enabled on this device.");
      } else {
        await disableWebPushDevice(pushDeviceId);
        setPushDeviceId(null);
        setPushDevices(await apiClient.listDevices());
        setNotice("Push notifications disabled for this device.");
      }
    });
  }
  async function uploadPhoto(e) {
    const file = e.target.files?.[0]; e.target.value = "";
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) { setError("Choose a JPEG, PNG or WebP image under 10 MB."); return; }
    setPhotoError("");
    await run("photo", async () => { try { const up = await uploadFileViaBackend("profile-images", file); await apiClient.updateMyProfile({ photo_file_id: up.file_id }); await refreshProfile(true); setNotice("Profile photo saved."); } catch (err) { setPhotoError(err.message || "Photo could not be saved."); throw err; } });
  }
  async function removePhoto() {
    await run("photo", async () => { await apiClient.updateMyProfile({ photo_file_id: null }); await refreshProfile(true); setNotice("Profile photo removed."); });
  }
  async function changeEmail(e) {
    e.preventDefault();
    await run("email", async () => {
      const result = await apiClient.requestEmailChange({ new_email: emailForm.new_email.trim(), current_password: emailForm.current_password });
      setEmailForm({ new_email: "", current_password: "" }); setNotice(result.message);
    });
  }
  async function changePassword(e) {
    e.preventDefault();
    if (passwordMismatch || passwordForm.new_password !== passwordForm.confirm) { setError("New passwords do not match."); return; }
    await run("password", async () => {
      await apiClient.changePassword({ current_password: passwordForm.current_password, new_password: passwordForm.new_password });
      setPasswordForm({ current_password: "", new_password: "", confirm: "" }); logout();
      setNotice("Password changed. Please sign in with your new password.");
    });
  }
  function jump(id) { setActive(id); document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }); }
  function signOut() { logout(); router.replace("/login"); }

  const visibleChoices = choices.filter(([key]) => role === "nursery" || key === "orders");

  return (
    <div className="space-y-6 pb-10">
      <Toast type={error ? "error" : "notice"} message={error || notice} onClose={() => { setError(""); setNotice(""); }} />
      <PageHeader
        title="Profile and settings"
        description="Manage your personal details, account security and notifications in one place."
        breadcrumbs={[{ label: "Home", href: "/" }, { label: "Settings" }]}
        actions={isAuthenticated ? <button type="button" onClick={signOut} className={ghostBtn}><LogOut size={16} />Sign out</button> : null}
      />

      {isLoading ? (
        <div className="space-y-5" aria-busy="true">
          <div className="h-40 animate-pulse rounded-2xl bg-[#e8f0e9]" />
          <div className="h-72 animate-pulse rounded-2xl bg-[#eef4ef]" />
        </div>
      ) : !isAuthenticated ? (
        <div className="rounded-2xl border border-[#e1e9e2] bg-white p-8 text-center shadow-sm">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#e8f3ea] text-[#145c36]"><Lock size={22} /></span>
          <h2 className="mt-4 text-lg font-semibold text-[#14301f]">Sign in to manage your account</h2>
          <p className="mt-1 text-sm text-slate-500">Your profile, security and alert settings are available after you sign in.</p>
          <Link href="/login" className={`${primaryBtn} mt-5`}>Sign in</Link>
        </div>
      ) : (
        <>
          {/* identity banner */}
          <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0f3a25] via-[#145532] to-[#276d43] p-5 text-white shadow-[0_24px_48px_-24px_rgba(15,58,37,0.8)] sm:p-8">
            <Sprout aria-hidden size={220} strokeWidth={1} className="pointer-events-none absolute -right-10 -top-8 text-white/[0.06]" />
            <div className="relative flex flex-wrap items-center gap-5 sm:gap-6">
              <div className="relative">
                <div className="flex h-24 w-24 items-center justify-center overflow-hidden rounded-full bg-[#e8f3ea] text-2xl font-semibold text-[#145c36] ring-4 ring-white/20">
                  {photoUrl ? <img src={photoUrl} alt="Your profile" onError={() => { setPhotoUrl(""); setPhotoError("Photo could not be displayed. Check the storage connection and try again."); }} className="h-full w-full object-cover" /> : (initials || <UserRound size={36} />)}
                </div>
                <label className="absolute -bottom-1 -right-1 flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-white text-[#145c36] shadow-lg transition hover:scale-105 focus-within:ring-4 focus-within:ring-white/40" title="Change photo">
                  {busy === "photo" ? <Spinner /> : <Camera size={16} />}
                  <input type="file" aria-label="Change profile photo" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={Boolean(busy)} onChange={uploadPhoto} />
                </label>
              </div>
              <div className="min-w-0 flex-1">
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-green-100/75">Your profile</p>
                <h2 className="break-words text-xl font-semibold tracking-tight sm:text-2xl">{profile.display_name || "Your account"}</h2>
                <p className="mt-0.5 break-all text-sm text-green-100/80">{email || "Email not available"}</p>
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs font-medium">
                  <span className="rounded-full bg-white/15 px-3 py-1">{ROLE_LABELS[role] || role}</span>
                  <span className={`inline-flex items-center gap-1 rounded-full px-3 py-1 ${user?.email_verified ? "bg-emerald-400/20 text-emerald-100" : "bg-amber-300/20 text-amber-100"}`}>
                    <BadgeCheck size={13} />{user?.email_verified ? "Email verified" : "Email not verified"}
                  </span>
                </div>
              </div>
              <div className="w-full rounded-2xl border border-white/15 bg-white/10 p-4 text-xs leading-5 text-green-100/85 sm:w-auto sm:max-w-xs">
                <p className="font-semibold text-white">Profile photo</p>
                <p className="mt-1">Use the camera button to upload a JPEG, PNG or WebP image up to 10 MB.</p>
                {user?.photo_file_id && <button type="button" disabled={Boolean(busy)} onClick={() => void removePhoto()} className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 font-medium text-white transition hover:bg-white/20 disabled:opacity-50"><Trash2 size={13} />Remove photo</button>}
                {photoError && <p role="alert" className="mt-2 break-words text-red-100">{photoError}</p>}
              </div>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-[220px_1fr]">
            {/* section nav */}
            <nav aria-label="Settings sections" className="lg:sticky lg:top-24 lg:self-start">
              <ul className="flex gap-2 overflow-x-auto rounded-2xl border border-[#e1e9e2] bg-white p-1.5 shadow-sm lg:flex-col">
                {sections.map(([id, label, Icon]) => (
                  <li key={id} className="flex-1 lg:flex-none">
                    <button type="button" onClick={() => jump(id)} aria-current={active === id ? "true" : undefined}
                      className={`flex w-full items-center gap-2.5 whitespace-nowrap rounded-xl px-3.5 py-2.5 text-sm font-medium transition ${active === id ? "bg-[#145c36] text-white shadow" : "text-[#3b5545] hover:bg-[#f3f8f4]"}`}>
                      <Icon size={16} />{label}
                    </button>
                  </li>
                ))}
                {role === "nursery" && (
                  <li className="flex-1 lg:flex-none lg:border-t lg:border-[#edf2ee] lg:pt-1.5">
                    <Link href="/nursery-profile" className="flex w-full items-center gap-2.5 whitespace-nowrap rounded-xl px-3.5 py-2.5 text-sm font-medium text-[#145c36] transition hover:bg-[#f3f8f4]"><Sprout size={16} />Nursery profile</Link>
                  </li>
                )}
              </ul>
            </nav>

            <div className="space-y-6">
              {/* profile */}
              <Card id="profile" icon={UserRound} title="Personal details" description="Your name, contact number and language.">
                <form onSubmit={saveProfile} className="grid gap-5 sm:grid-cols-2">
                  <Field label="Full name" icon={UserRound}>
                    <input required maxLength="100" className={input} value={profile.display_name} onChange={e => setProfile({ ...profile, display_name: e.target.value })} />
                  </Field>
                  <Field label="Phone number" icon={Phone} hint="Optional. Used only for account contact.">
                    <input type="tel" maxLength="30" minLength={profile.phone_number ? 5 : undefined} className={input} value={profile.phone_number} onChange={e => setProfile({ ...profile, phone_number: e.target.value })} />
                  </Field>
                  <div className="sm:col-span-2 sm:max-w-sm">
                    <Field label="Preferred language" icon={Languages} hint="Save your profile to apply and store your display language.">
                      <select className={input} value={profile.preferred_language} onChange={event => { const code = event.target.value; setProfile({ ...profile, preferred_language: code }); }}>
                        {languages.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
                      </select>
                    </Field>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#edf2ee] pt-5 sm:col-span-2">
                    <p className="text-xs text-slate-500">{profileDirty ? "You have unsaved changes." : "All changes saved."}</p>
                    <button disabled={Boolean(busy) || !profileDirty} className={primaryBtn}>{busy === "profile" ? <><Spinner />Saving...</> : <><Check size={16} />Save profile</>}</button>
                  </div>
                </form>
              </Card>

              {/* security */}
              <Card id="security" icon={ShieldCheck} title="Account security" description="Confirm your current password to change your sign-in details.">
                <form onSubmit={changeEmail} className="space-y-4">
                  <div className="flex items-center gap-2"><Mail size={16} className="text-[#145c36]" /><h3 className="font-semibold text-[#14301f]">Change email</h3></div>
                  <p className="text-xs leading-5 text-slate-500">Current email: <span className="font-medium text-[#1c3d28]">{email || "Not available"}</span>. We will send a link to the new address. Verify it, then sign in again.</p>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="New email"><input required type="email" maxLength="254" className={input} value={emailForm.new_email} onChange={e => setEmailForm({ ...emailForm, new_email: e.target.value })} /></Field>
                    <Field label="Current password"><PasswordInput autoComplete="current-password" value={emailForm.current_password} onChange={e => setEmailForm({ ...emailForm, current_password: e.target.value })} /></Field>
                  </div>
                  <button disabled={Boolean(busy)} className={primaryBtn}>{busy === "email" ? <><Spinner />Sending...</> : "Send verification link"}</button>
                </form>

                <form onSubmit={changePassword} className="mt-8 space-y-4 border-t border-[#edf2ee] pt-7">
                  <div className="flex items-center gap-2"><Lock size={16} className="text-[#145c36]" /><h3 className="font-semibold text-[#14301f]">Change password</h3></div>
                  <Field label="Current password"><PasswordInput autoComplete="current-password" value={passwordForm.current_password} onChange={e => setPasswordForm({ ...passwordForm, current_password: e.target.value })} /></Field>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="New password" hint="At least 8 characters.">
                      <PasswordInput autoComplete="new-password" minLength="8" value={passwordForm.new_password} onChange={e => setPasswordForm({ ...passwordForm, new_password: e.target.value })} />
                      <Strength password={passwordForm.new_password} />
                    </Field>
                    <Field label="Confirm new password">
                      <PasswordInput autoComplete="new-password" minLength="8" value={passwordForm.confirm} onChange={e => setPasswordForm({ ...passwordForm, confirm: e.target.value })} />
                      {passwordMismatch && <span className="mt-1.5 block text-xs font-normal text-red-600">Passwords do not match yet.</span>}
                    </Field>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-xs text-slate-500">You will be signed out after changing your password.</p>
                    <button disabled={Boolean(busy) || passwordMismatch} className={primaryBtn}>{busy === "password" ? <><Spinner />Updating...</> : "Change password"}</button>
                  </div>
                </form>
              </Card>

              {/* alerts */}
              <Card id="alerts" icon={Bell} title="In-app alerts" description="Choose which updates appear on the notifications page and the bell.">
                <form onSubmit={savePreferences}>
                  <div className="-mx-3 divide-y divide-[#f0f4f1]">
                    {visibleChoices.map(([key, label, description]) => (
                      <Toggle key={key} label={label} description={description} checked={Boolean(preferences[key])} onChange={e => setPreferences({ ...preferences, [key]: e.target.checked })} />
                    ))}
                  </div>
                  <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#edf2ee] pt-5">
                    <p className="text-xs text-slate-500">
                      {pushSupported()
                        ? `${pushDevices.length} registered device${pushDevices.length === 1 ? "" : "s"} for FCM alerts.`
                        : "Push notifications are not supported in this browser."}
                    </p>
                    <button disabled={Boolean(busy) || !prefsDirty} className={primaryBtn}>{busy === "alerts" ? <><Spinner />Saving...</> : "Save alert preferences"}</button>
                  </div>
                </form>

                <div className="mt-6 border-t border-[#edf2ee] pt-5">
                  <Toggle
                    label="Push notifications on this device (FCM)"
                    description="Receive alerts for new marketplace orders, order status updates, plant request replies, and low seed stock."
                    checked={Boolean(pushDeviceId)}
                    onChange={e => void togglePush(e.target.checked)}
                  />
                </div>
              </Card>

              {/* data & low-bandwidth */}
              <Card id="data" icon={Wifi} title="Data & low-bandwidth mode" description="Reduce mobile data usage in rural areas and weak network zones.">
                <Toggle
                  label="Low-bandwidth mode"
                  description="Uses stronger image compression (960px JPEG), skips auto-loading 3D polyhouse views, and reduces background polling intervals."
                  checked={lowBandwidth}
                  onChange={e => {
                    setLowBandwidth(e.target.checked);
                    setNotice(e.target.checked ? "Low-bandwidth mode enabled." : "Low-bandwidth mode disabled.");
                  }}
                />
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
