"use client";
import React, { createContext, useContext, useEffect, useState } from "react";
import en from "@/messages/en.json";
import hi from "@/messages/hi.json";
import te from "@/messages/te.json";
import { AUTH_TRANSLATIONS, LANGUAGE_OPTIONS, NAV_TRANSLATIONS } from "./extra-languages";
const DICTIONARIES = { en, hi, te };
const LanguageContext = createContext(undefined);
const STORAGE_KEY = "krishinest_ai_lang";
export function LanguageProvider({ children }) {
    const [language, setLanguageState] = useState("en");
    useEffect(() => {
        const cookie = document.cookie.split("; ").find(value => value.startsWith("googtrans="));
        const saved = cookie?.slice("googtrans=".length).split("/").pop();
        if (LANGUAGE_OPTIONS.some(([code]) => code === saved)) setLanguageState(saved);
    }, []);
    useEffect(() => {
        window.googleTranslateInit = () => {
            if (window.google?.translate?.TranslateElement && document.getElementById("google_translate_element")) {
                new window.google.translate.TranslateElement({
                    pageLanguage: "en",
                    includedLanguages: LANGUAGE_OPTIONS.map(([code]) => code).join(","),
                    autoDisplay: false,
                }, "google_translate_element");
            }
        };
        if (window.google?.translate?.TranslateElement) {
            window.googleTranslateInit();
        } else if (!document.getElementById("google-translate-script")) {
            const script = document.createElement("script");
            script.id = "google-translate-script";
            script.src = "https://translate.google.com/translate_a/element.js?cb=googleTranslateInit";
            script.async = true;
            document.body.appendChild(script);
        }
        return () => { delete window.googleTranslateInit; };
    }, []);
    const setLanguage = (lang) => {
        if (!LANGUAGE_OPTIONS.some(([code]) => code === lang)) return;
        try {
            window.localStorage.setItem(STORAGE_KEY, lang);
        }
        catch {
            // The translation cookie still works if storage is unavailable.
        }
        if (lang === language) return;
        document.cookie = "googtrans=; Max-Age=0; path=/";
        document.cookie = `googtrans=; Max-Age=0; path=/; domain=${window.location.hostname}`;
        if (lang !== "en") document.cookie = `googtrans=/en/${lang}; path=/; SameSite=Lax`;
        window.location.reload();
    };
    const t = (path) => {
        const parts = path.split(".");
        if (parts[0] === "auth") {
            const translated = AUTH_TRANSLATIONS[language]?.[parts[1]] || AUTH_TRANSLATIONS.en?.[parts[1]];
            return translated && !translated.includes("?") ? translated : (AUTH_TRANSLATIONS.en[parts[1]] || path);
        }
        const navTranslation = NAV_TRANSLATIONS[language]?.[path] || NAV_TRANSLATIONS.en?.[path];
        if (navTranslation) return navTranslation;
        let current = DICTIONARIES[language] || DICTIONARIES.en;
        for (const part of parts) {
            if (current && typeof current === "object" && part in current) {
                current = current[part];
            }
            else {
                current = undefined;
                break;
            }
        }
        if (typeof current === "string")
            return current;
        // fallback to English
        let fallback = DICTIONARIES.en;
        for (const part of parts) {
            if (fallback && typeof fallback === "object" && part in fallback) {
                fallback = fallback[part];
            }
            else {
                return path;
            }
        }
        return typeof fallback === "string" ? fallback : path;
    };
    return (<LanguageContext.Provider value={{ language, setLanguage, t }}>
      {children}
      <div id="google_translate_element" style={{ display: "none" }} />
    </LanguageContext.Provider>);
}
export function useLanguage() {
    const ctx = useContext(LanguageContext);
    if (!ctx) {
        throw new Error("useLanguage must be used within LanguageProvider");
    }
    return ctx;
}
