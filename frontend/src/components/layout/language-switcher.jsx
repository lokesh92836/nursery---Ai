"use client";
import { Globe } from "lucide-react";
import { useLanguage } from "@/features/i18n/language-context";

export { LANGUAGE_OPTIONS as LANGUAGES } from "@/features/i18n/extra-languages";
import { LANGUAGE_OPTIONS as LANGUAGES } from "@/features/i18n/extra-languages";
export function LanguageSwitcher({ compact = false }) {
  const { language, setLanguage, t } = useLanguage();
  return <label className={`notranslate inline-flex h-9 items-center gap-2 rounded-lg border border-[#E2E8E3] bg-white px-2.5 text-[#64748B] shadow-sm ${compact ? "max-w-[170px]" : "max-w-[220px]"}`}>
    <Globe className="h-4 w-4 shrink-0" aria-hidden="true"/>
    <span className="sr-only">{t("common.language")}</span>
    <select aria-label={t("common.language")} className="min-w-0 cursor-pointer bg-transparent text-xs font-medium text-[#304D3A] outline-none" value={language} onChange={event => setLanguage(event.target.value)}>
      {LANGUAGES.map(([code, label]) => <option value={code} key={code}>{label}</option>)}
    </select>
  </label>;
}
