"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { LogOut, LogIn, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useNotifications } from "@/features/notifications/notification-context";
import { useAuth } from "@/features/auth/auth-context";
import { useLanguage } from "@/features/i18n/language-context";
import { getNavForRole, ROLE_DEFAULT_HOME, ROLE_LABELS } from "@/lib/permissions";
import { NavIcon } from "@/components/layout/nav-icon";
export function RoleSidebar() {
    const pathname = usePathname();
    const router = useRouter();
    const { role, isAuthenticated, user, email, logout } = useAuth();
    const signOut = () => { logout(); router.replace("/login"); };
    const { t } = useLanguage();
    const { notifications, seen } = useNotifications();
    const unread = notifications.filter(item => !seen.includes(item.id)).length;
    const [collapsed, setCollapsed] = useState(false);
    useEffect(() => { try { setCollapsed(localStorage.getItem("farmer_sidebar_collapsed") === "true"); } catch {} }, []);
    const toggleCollapsed = () => setCollapsed(current => { try { localStorage.setItem("farmer_sidebar_collapsed", String(!current)); } catch {} return !current; });
    const compact = role === "farmer" && collapsed;
    const itemLabel = item => role === "farmer" ? t(`farmerNav.${item.key}`) : (item.label || t(item.labelKey));
    const toggleLabel = t(compact ? "farmerNav.expand" : "farmerNav.collapse");
    const roleLabel = t(`mobileNav.roles.${role}`);
    const items = getNavForRole(role);
    const grouped = items.reduce((acc, item) => {
        if (!acc[item.section])
            acc[item.section] = [];
        acc[item.section].push(item);
        return acc;
    }, {});
    return (<aside className={`hidden lg:sticky lg:top-0 lg:flex lg:h-screen ${compact ? "lg:w-[72px]" : "lg:w-[248px]"} lg:shrink-0 lg:self-start lg:flex-col bg-[#0A5030] text-white border-r border-[#063820]`}>
      <div className={`flex h-16 shrink-0 items-center gap-2.5 border-b border-white/10 ${compact ? "justify-center px-2" : "px-5"}`}>
        {compact ? (
          <Link
            href={ROLE_DEFAULT_HOME[role] || "/farmer"}
            aria-label="KrishiNest-AI home"
          >
            <Image src="/favicon.svg" alt="" width={36} height={36} className="h-9 w-9" />
          </Link>
        ) : (
          <div>
            <Link href={ROLE_DEFAULT_HOME[role] || "/farmer"} className="block">
              <Image
                src="/logo.svg"
                alt="KrishiNest-AI"
                width={132}
                height={40}
                className="h-10 w-[132px] object-contain object-left"
              />
            </Link>
            <p className="text-[11px] font-normal text-[#DCEEE3]/80">{roleLabel}</p>
          </div>
        )}
      </div>

      {role === "farmer" && <div className="shrink-0 border-b border-white/10 px-3 py-2">
      </div>}

      <nav id="sidebar-navigation" className="min-h-0 flex-1 space-y-5 overflow-x-hidden overflow-y-auto overscroll-contain px-3 py-4" aria-label="Sidebar Navigation">
        {Object.entries(grouped).map(([section, sectionItems]) => (<div key={section} className="space-y-1">
            {!compact && <p className="px-3 text-[11px] font-medium uppercase tracking-wider text-[#DCEEE3]/65">
              {role === "farmer" ? t(`farmerNav.${section}`) : t(`mobileNav.sections.${section}`)}
            </p>}
            {sectionItems.map((item) => {
                const active = pathname === item.href ||
                    (item.href !== "/" && pathname.startsWith(`${item.href}/`));
                return (<Link key={item.key} href={item.href} title={itemLabel(item)} aria-label={itemLabel(item)} aria-current={active ? "page" : undefined} className={`relative flex min-h-[40px] items-center gap-2.5 rounded-[10px] py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DCEEE3] ${compact ? "justify-center px-0" : "px-3"} ${active
                        ? "bg-[#DCEEE3] text-[#063820]"
                        : "text-white/90 hover:bg-[#12633E] hover:text-white"}`}>
                  <NavIcon name={item.icon} className="h-4 w-4 shrink-0"/>
                  {!compact && <span className="truncate">{itemLabel(item)}</span>}
                  {item.key === "notifications" && unread > 0 && <span className={`${compact ? "absolute right-0 top-0" : "ml-auto"} rounded-full bg-white px-1 text-xs text-[#063820]`}>{unread > 99 ? "99+" : unread}</span>}
                </Link>);
            })}
          </div>))}
      </nav>

      {compact ? <div className="shrink-0 border-t border-white/10 p-3">
        {isAuthenticated ? <button type="button" onClick={signOut} className="flex h-10 w-full items-center justify-center rounded-[10px] text-[#DCEEE3] transition-colors hover:bg-[#12633E] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DCEEE3]" aria-label="Sign out" title="Sign out"><LogOut className="h-4 w-4"/></button> : <Link href="/login" className="flex h-10 w-full items-center justify-center rounded-[10px] bg-[#DCEEE3] text-[#063820] hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white" aria-label="Sign in / Register" title="Sign in / Register"><LogIn className="h-4 w-4"/></Link>}
      </div> : <div className="shrink-0 border-t border-white/10 p-3">
        {isAuthenticated ? (<div className="flex items-center justify-between gap-2 rounded-[10px] bg-[#063820] px-3 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-white">
                {user?.display_name || email || "Signed-in user"}
              </p>
              <p className="truncate text-[11px] text-[#DCEEE3]/75">
                {roleLabel}
              </p>
            </div>
            <button type="button" onClick={signOut} className="rounded-[8px] p-1.5 text-[#DCEEE3] hover:bg-[#12633E] hover:text-white" aria-label="Sign out" title="Sign out">
              <LogOut className="h-4 w-4"/>
            </button>
          </div>) : (<Link href="/login" className="flex min-h-[40px] items-center justify-center gap-2 rounded-[10px] bg-[#DCEEE3] px-3 py-2 text-sm font-medium text-[#063820] hover:bg-white transition-colors">
            <LogIn className="h-4 w-4"/>
            <span>Sign in / Register</span>
          </Link>)}
      </div>}
    </aside>);
}
