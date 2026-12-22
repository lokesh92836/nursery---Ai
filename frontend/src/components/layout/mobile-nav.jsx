"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { ChevronDown, LogIn, LogOut, Menu, X } from "lucide-react";
import { useAuth } from "@/features/auth/auth-context";
import { useLanguage } from "@/features/i18n/language-context";
import { getNavForRole, ROLE_LABELS } from "@/lib/permissions";
import { NavIcon } from "@/components/layout/nav-icon";
import { LanguageSwitcher } from "@/components/layout/language-switcher";

export function MobileNav() {
  const pathname = usePathname();
  const router = useRouter();
  const { role, isAuthenticated, previewRole, setPreviewRole, logout } = useAuth();
  const { t } = useLanguage();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [expandedSections, setExpandedSections] = useState({});
  const menuButton = useRef(null);
  const closeButton = useRef(null);
  const drawer = useRef(null);
  const items = getNavForRole(role);
  const grouped = items.reduce((sections, item) => {
    if (!sections[item.section]) sections[item.section] = [];
    sections[item.section].push(item);
    return sections;
  }, {});

  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!drawerOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButton.current?.focus();
    const handleKey = event => {
      if (event.key === "Escape") {
        setDrawerOpen(false);
        menuButton.current?.focus();
      } else if (event.key === "Tab") {
        const controls = drawer.current?.querySelectorAll('a[href], button:not([disabled]), select:not([disabled])');
        if (!controls?.length) return;
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKey);
    };
  }, [drawerOpen]);

  useEffect(() => {
    if (!drawerOpen) return;
    const active = getNavForRole(role).find(item => pathname === item.href || (item.href !== "/" && pathname.startsWith(`${item.href}/`)));
    if (active) setExpandedSections(current => ({ ...current, [active.section]: true }));
  }, [drawerOpen, pathname, role]);

  const itemLabel = item => role === "farmer" ? t(`farmerNav.${item.key}`) : (item.label || t(item.labelKey));
  const sectionLabel = section => role === "farmer"
    ? t(`farmerNav.${section}`)
    : t(`mobileNav.sections.${section}`);
  const roleLabel = currentRole => t(`mobileNav.roles.${currentRole}`) || ROLE_LABELS[currentRole];

  function signOut() {
    setDrawerOpen(false);
    logout();
    router.replace("/login");
  }

  return (
    <>
      <button
        ref={menuButton}
        type="button"
        onClick={() => setDrawerOpen(true)}
        aria-expanded={drawerOpen}
        aria-controls="mobile-navigation-menu"
        aria-label={t("mobileNav.open")}
        className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#E2E8E3] bg-white text-[#0A5030] transition hover:bg-[#F2F8F3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A5030] lg:hidden"
      >
        <Menu className="h-5 w-5" aria-hidden="true" />
      </button>

      {drawerOpen && createPortal(
        <div className="fixed inset-0 z-[70] flex justify-end lg:hidden">
          <button
            type="button"
            className="fixed inset-0 cursor-default bg-[#063820]/35"
            aria-label={t("mobileNav.close")}
            onClick={() => {
              setDrawerOpen(false);
              menuButton.current?.focus();
            }}
          />
          <div
            ref={drawer}
            id="mobile-navigation-menu"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation menu"
            className="relative flex h-full w-[min(26rem,95vw)] flex-col border-l border-[#E2E8E3] bg-[#F8FAF8] text-[#17251D] shadow-2xl"
          >
            <div className="flex h-16 shrink-0 items-center justify-between border-b border-[#E2E8E3] bg-white px-5">
              <Link
                href="/"
                onClick={() => setDrawerOpen(false)}
                className="flex items-center"
              >
                <Image
                  src="/logo.svg"
                  alt="KrishiNest-AI"
                  width={132}
                  height={40}
                  className="h-10 w-[132px] object-contain object-left"
                />
              </Link>
              <button
                ref={closeButton}
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  menuButton.current?.focus();
                }}
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#DCE8DF] bg-white text-[#0A5030] hover:bg-[#F2F8F3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A5030]"
                aria-label="Close navigation menu"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="shrink-0 px-5 pb-2 pt-5">
              <div className="flex items-center justify-between gap-3">
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#27915A]">
                  {t("mobileNav.explore")}
                </p>
                <LanguageSwitcher compact />
              </div>
              {!isAuthenticated && <p className="mt-1 text-xs text-[#64748B]">{t("mobileNav.browse")}</p>}
            </div>

            {!isAuthenticated && (
              <div className="mx-4 mb-2 rounded-xl border border-[#E2E8E3] bg-white p-3">
                <label htmlFor="mobile-preview-role" className="mb-1.5 block text-xs font-medium text-[#64748B]">
                  {t("mobileNav.previewRole")}
                </label>
                <select
                  id="mobile-preview-role"
                  value={previewRole ?? "farmer"}
                  onChange={event => setPreviewRole(event.target.value)}
                  className="w-full rounded-lg border border-[#DCE8DF] bg-white px-3 py-2 text-sm text-[#17251D] focus:border-[#0A5030] focus:outline-none focus:ring-2 focus:ring-[#0A5030]/15"
                >
                  {Object.keys(ROLE_LABELS).map(currentRole => (
                    <option key={currentRole} value={currentRole}>{roleLabel(currentRole)}</option>
                  ))}
                </select>
              </div>
            )}

            <nav aria-label="Mobile navigation" className="min-h-0 flex-1 space-y-1 overflow-y-auto px-4 pb-4">
              {Object.entries(grouped).map(([section, sectionItems]) => {
                const isExpanded = Boolean(expandedSections[section]);
                const isSingleItem = sectionItems.length === 1;
                if (isSingleItem) {
                  const item = sectionItems[0];
                  const active = pathname === item.href || (item.href !== "/" && pathname.startsWith(`${item.href}/`));
                  return (
                    <Link
                      key={item.key}
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setDrawerOpen(false)}
                      className={`flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors ${
                        active ? "bg-[#EAF4EC] text-[#08743C]" : "text-[#334155] hover:bg-[#EEF5EF]"
                      }`}
                    >
                      <NavIcon name={item.icon} className="h-4 w-4 shrink-0" />
                      <span>{itemLabel(item)}</span>
                    </Link>
                  );
                }

                return (
                  <section key={section} className="overflow-hidden rounded-xl">
                    <button
                      type="button"
                      onClick={() => setExpandedSections(current => ({ ...current, [section]: !current[section] }))}
                      aria-expanded={isExpanded}
                      className={`flex min-h-11 w-full items-center justify-between rounded-xl px-3 text-left text-sm font-semibold transition-colors ${
                        isExpanded ? "bg-[#EEF5EF] text-[#0A5030]" : "text-[#334155] hover:bg-[#EEF5EF]"
                      }`}
                    >
                      <span>{sectionLabel(section)}</span>
                      <ChevronDown className={`h-4 w-4 text-[#64748B] transition-transform ${isExpanded ? "rotate-180" : ""}`} aria-hidden="true" />
                    </button>
                    {isExpanded && (
                      <div className="space-y-1 pb-1 pl-2 pt-1">
                        {sectionItems.map(item => {
                          const active = pathname === item.href || (item.href !== "/" && pathname.startsWith(`${item.href}/`));
                          return (
                            <Link
                              key={item.key}
                              href={item.href}
                              aria-current={active ? "page" : undefined}
                              onClick={() => setDrawerOpen(false)}
                              className={`flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm transition-colors ${
                                active ? "bg-[#EAF4EC] font-semibold text-[#08743C]" : "text-[#475569] hover:bg-white"
                              }`}
                            >
                              <NavIcon name={item.icon} className="h-4 w-4 shrink-0" />
                              <span>{itemLabel(item)}</span>
                            </Link>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </nav>

            <div className="shrink-0 border-t border-[#E2E8E3] bg-white p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
              {isAuthenticated ? (
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-[#17251D]">{roleLabel(role)}</p>
                    <p className="text-xs text-[#64748B]">{t("mobileNav.signedIn")}</p>
                  </div>
                  <button
                    type="button"
                    onClick={signOut}
                    className="flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-medium text-[#475569] hover:bg-[#F2F8F3]"
                  >
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                    {t("common.signOut")}
                  </button>
                </div>
              ) : (
                <Link
                  href="/login"
                  onClick={() => setDrawerOpen(false)}
                  className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#168341] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#12633E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A5030] focus-visible:ring-offset-2"
                >
                  <LogIn className="h-4 w-4" aria-hidden="true" />
                  {t("common.signIn")}
                </Link>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
