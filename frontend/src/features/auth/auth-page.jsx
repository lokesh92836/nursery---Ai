"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { AlertCircle, CheckCircle2, ArrowRight, Eye, EyeOff } from "lucide-react";
import { useLanguage } from "@/features/i18n/language-context";
import { useAuth } from "@/features/auth/auth-context";
import { apiClient, ApiError, uploadFileViaBackend } from "@/lib/api-client";
import { ROLE_DEFAULT_HOME } from "@/lib/permissions";
import { LanguageSwitcher } from "@/components/layout/language-switcher";
import { NurseryFields } from "./nursery-fields";
import "./auth-page.css";

const roles = [{ value: "farmer", label: "Farmer" }, { value: "nursery", label: "Nursery" }];
const common = { email: z.string().trim().email("Enter a valid email address."), password: z.string().min(1, "Enter your password."), role: z.enum(["farmer", "nursery"], { required_error: "Select a role." }) };
const requiredText = z.string().trim().min(2, "Please complete this field.").max(120);
const optionalNumber = z.string().trim().transform(value => value === "" ? null : Number(value)).pipe(z.number().finite().nullable());
export const nurserySchema = z.object({
  nursery_name: requiredText, owner_name: requiredText, registration_number: z.string().trim().min(2, "Enter a registration or license number.").max(100),
  years_in_operation: z.string().trim().min(1, "Enter years in operation.").pipe(z.coerce.number().int().min(0).max(200)),
  address_line: z.string().trim().min(2, "Enter your address.").max(200), village_town: requiredText, mandal_taluk: requiredText, district: requiredText, state: requiredText,
  pin_code: z.string().trim().regex(/^\d{6}$/, "Enter a valid 6-digit PIN code."),
  phone_number: z.string().trim().min(5, "Enter a valid phone number.").max(30),
  whatsapp_number: z.string().trim().refine(v => !v || (v.length >= 5 && v.length <= 30), "Enter a valid WhatsApp number.").transform(v => v || null),
  latitude: optionalNumber.refine(v => v === null || (v >= -90 && v <= 90), "Enter a valid latitude."),
  longitude: optionalNumber.refine(v => v === null || (v >= -180 && v <= 180), "Enter a valid longitude."),
  nursery_type: z.enum(["retail", "wholesale", "both"], { errorMap: () => ({ message: "Select a nursery type." }) }),
  categories: z.array(z.enum(["fruit", "vegetable", "ornamental", "medicinal", "forest", "plantation"])).min(1, "Select at least one category."),
  specialties: z.string().trim().min(2, "Enter your specialties.").max(500),
  production_capacity: z.string().trim().min(1, "Enter production capacity.").pipe(z.coerce.number().int().min(0).max(100000000)),
  capacity_period: z.enum(["month", "season"]), delivery_available: z.boolean(), delivery_radius_km: optionalNumber,
  operating_hours: z.string().trim().max(200), facilities: z.string().trim().max(500), team_contacts: z.string().trim().max(500),
}).superRefine((value, ctx) => {
  if ((value.latitude === null) !== (value.longitude === null)) ctx.addIssue({ code: "custom", path: ["longitude"], message: "Enter both coordinates or leave both blank." });
  if (value.delivery_available && value.delivery_radius_km !== null && (value.delivery_radius_km <= 0 || value.delivery_radius_km > 10000)) ctx.addIssue({ code: "custom", path: ["delivery_radius_km"], message: "Enter a valid delivery radius." });
});
const loginSchema = z.object({ email: common.email, password: common.password });
const registerSchema = z.object({ ...common, nursery: z.any().optional(), display_name: z.string().trim().min(2, "Enter your full name.").max(100), password: z.string().min(8, "Use at least 8 characters.").max(128), consent: z.boolean().refine(Boolean, "Please accept the privacy terms.") }).superRefine((value, ctx) => {
  if (value.role !== "nursery") return;
  const result = nurserySchema.safeParse(value.nursery);
  if (!result.success) result.error.issues.forEach(issue => ctx.addIssue({ ...issue, path: ["nursery", ...issue.path] }));
});

export function AuthPage({ mode }) {
  const { t } = useLanguage();
  const signingUp = mode === "register";
  const router = useRouter();
  const { login, register: registerAccount } = useAuth();
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [resetMode, setResetMode] = useState(false);
  const [resetEmail, setResetEmail] = useState("");
  const [resetBusy, setResetBusy] = useState(false);
  const [photos, setPhotos] = useState([]);
  const { register, handleSubmit, watch, setValue, formState: { errors, isSubmitting } } = useForm({ resolver: zodResolver(signingUp ? registerSchema : loginSchema), defaultValues: { role: "farmer", consent: false, nursery: { nursery_name: "", owner_name: "", registration_number: "", years_in_operation: "", address_line: "", village_town: "", mandal_taluk: "", district: "", state: "", pin_code: "", phone_number: "", whatsapp_number: "", latitude: "", longitude: "", nursery_type: "", categories: [], specialties: "", production_capacity: "", capacity_period: "month", delivery_available: false, delivery_radius_km: "", operating_hours: "", facilities: "", team_contacts: "" } } });
  const role = watch("role");
  const delivery = watch("nursery.delivery_available");

  async function submit(values) {
    setError(""); setSuccess("");
    if (values.role === "nursery" && (photos.length > 5 || photos.some(file => !["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024))) {
      setError("Choose up to five JPEG, PNG, or WebP images, each no larger than 10 MB.");
      return;
    }
    try {
      const nursery = signingUp && values.role === "nursery" ? nurserySchema.parse(values.nursery) : null;
      if (nursery && !nursery.delivery_available) nursery.delivery_radius_km = null;
      const session = signingUp ? await registerAccount(values.email, values.password, values.display_name, values.role, nursery) : await login(values.email, values.password);
      let photoWarning = "";
      if (signingUp && values.role === "nursery" && photos.length) {
        try {
          const currentProfile = await apiClient.getMyProfile();
          const existingPhotos = currentProfile.nursery_details?.photo_file_ids || [];
          if (existingPhotos.length + photos.length > 5) throw new Error("Your profile can have at most five nursery photos.");
          const savedPhotos = [...existingPhotos];
          for (const photo of photos) {
            const uploaded = await uploadFileViaBackend("nursery-images", photo);
            savedPhotos.push(uploaded.file_id);
            await apiClient.updateMyProfile({ nursery_details: { ...nursery, delivery_radius_km: nursery.delivery_available ? nursery.delivery_radius_km : null, photo_file_ids: savedPhotos } });
          }
        } catch (err) {
          photoWarning = `Your account was created, but some nursery photos could not be saved. ${err instanceof Error ? err.message : "Please try again later."}`;
        }
      }
      const message = photoWarning || (signingUp ? "Account created successfully. Welcome to KrishiNest-AI!" : "Signed in successfully. Welcome back!");
      setSuccess(message);
      try { sessionStorage.setItem("krishinest_auth_message", message); } catch {}
      router.replace(ROLE_DEFAULT_HOME[session.role] || "/farmer");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
    }
  }

  async function resetPassword(event) {
    event.preventDefault(); setError(""); setSuccess(""); setResetBusy(true);
    try { const result = await apiClient.passwordReset({ email: resetEmail.trim() }); setSuccess(result.message); }
    catch (err) { setError(err instanceof ApiError ? err.message : "Unable to send a reset link. Please try again."); }
    finally { setResetBusy(false); }
  }

  return <main className={`auth-screen${signingUp ? " auth-register" : ""}`}><section className="auth-story"><div className="auth-story-inner"><Link href="/login" className="auth-brand"><Image src="/logo.svg" alt="KrishiNest-AI" width={160} height={48}/></Link><div className="auth-story-copy"><p className="auth-overline">For the people who grow</p><h1>Good things<br/><em>grow together.</em></h1><p>From the first seed to the final harvest, we’re here for every step of your journey.</p><div className="auth-landscape" aria-hidden="true"><div className="auth-sun"/><div className="auth-hill auth-hill-back"/><div className="auth-hill auth-hill-front"/><span>ROOTED IN BETTER GROWING</span></div></div><p className="auth-story-footer">A little care goes a long way. ✳</p></div></section><section className="auth-form-side"><div className="auth-top"><span>WELCOME TO KRISHINEST-AI</span><LanguageSwitcher compact/></div><div className="auth-card"><div className="auth-card-inner"><p className="auth-overline">{resetMode ? "Account recovery" : signingUp ? "A fresh start for your farm" : "Your growing space awaits"}</p><h2>{resetMode ? t("auth.reset") : signingUp ? "Let’s grow together." : t("auth.welcome")}</h2><p className="auth-intro">{resetMode ? "We’ll send a reset link to your email address." : signingUp ? "Create your account to get started." : t("auth.intro")}</p>
    {error && <div className="auth-message error" role="alert"><AlertCircle size={17}/><span>{error}</span></div>}
    {success && <div className="auth-message success" role="status"><CheckCircle2 size={17}/><span>{success}</span></div>}
    {resetMode ? <form className="auth-form" onSubmit={resetPassword}><label htmlFor="reset-email">{t("auth.email")}</label><input id="reset-email" type="email" autoComplete="email" required value={resetEmail} onChange={e => setResetEmail(e.target.value)} placeholder="you@example.com"/><button className="auth-submit" disabled={resetBusy}>{resetBusy ? "Sending…" : t("auth.sendReset")}</button><button className="auth-back" type="button" onClick={() => { setResetMode(false); setError(""); setSuccess(""); }}>{t("auth.back")}</button></form> : <form className="auth-form" onSubmit={handleSubmit(submit)} noValidate>
      {signingUp && <><label htmlFor="display_name">{t("auth.name")}</label><input id="display_name" autoComplete="name" placeholder="Your full name" {...register("display_name")} aria-invalid={!!errors.display_name}/>{errors.display_name && <p className="auth-error">{errors.display_name.message}</p>}</>}
      <label htmlFor="email">{t("auth.email")}</label><input id="email" type="email" autoComplete="email" placeholder="you@example.com" {...register("email")} aria-invalid={!!errors.email}/>{errors.email && <p className="auth-error">{errors.email.message}</p>}
      <div className="auth-label-row"><label htmlFor="password">{t("auth.password")}</label>{!signingUp && <button type="button" onClick={() => { setResetMode(true); setError(""); setSuccess(""); }}>{t("auth.forgot")}</button>}</div><div className="auth-password"><input id="password" type={showPassword ? "text" : "password"} autoComplete={signingUp ? "new-password" : "current-password"} placeholder={signingUp ? "At least 8 characters" : "Enter your password"} {...register("password")} aria-invalid={!!errors.password}/><button type="button" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={17}/> : <Eye size={17}/>}</button></div>{errors.password && <p className="auth-error">{errors.password.message}</p>}
      {signingUp && <><label htmlFor="role">{t("auth.role")}</label><select id="role" {...register("role")} aria-invalid={!!errors.role}>{roles.map(item => <option value={item.value} key={item.value}>{t(`auth.${item.value === "nursery" ? "nursery" : item.value}`)}</option>)}</select>{errors.role && <p className="auth-error">{errors.role.message}</p>}</>}
      {signingUp && role === "nursery" && <NurseryFields register={register} errors={errors} delivery={delivery} setValue={setValue} setPhotos={setPhotos}/>}
      {signingUp && <><label className="auth-consent"><input type="checkbox" {...register("consent")}/><span>I agree to the <Link href="/about#architecture">privacy and data terms</Link>.</span></label>{errors.consent && <p className="auth-error">{errors.consent.message}</p>}</>}
      <button className="auth-submit" disabled={isSubmitting} type="submit">{isSubmitting ? (signingUp ? "Creating account…" : "Signing in…") : (signingUp ? t("auth.create") : t("auth.signIn"))} <ArrowRight size={16}/></button>
    </form>}
    {!resetMode && <div className="auth-switch">{signingUp ? "Already have an account?" : "New to KrishiNest-AI?"} <Link href={signingUp ? "/login" : "/register"}>{signingUp ? t("auth.signIn") : "Create an account"}</Link></div>}
    </div></div><p className="auth-bottom">Grown with care, from nursery to field.</p></section></main>;
}
