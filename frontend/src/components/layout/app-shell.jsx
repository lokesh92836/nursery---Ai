"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { Search, UserCircle2 } from "lucide-react";
import { useAuth } from "@/features/auth/auth-context";
import { ROLE_DEFAULT_HOME, ROLE_LABELS } from "@/lib/permissions";
import { RoleSidebar } from "@/components/layout/role-sidebar";
import { MobileNav } from "@/components/layout/mobile-nav";
import { LanguageSwitcher } from "@/components/layout/language-switcher";
import { NotificationBell } from "@/components/layout/notification-bell";
import { SyncStatusBadge } from "@/components/layout/sync-status-badge";
import { PageLoading } from "@/components/shared/page-loading";
import { Skeleton } from "@/components/ui/skeleton";

export function AppShell({ children }) {
  const router = useRouter();
  const { isAuthenticated, isLoading: authLoading, role, user, email } = useAuth();
  const [quickSearch, setQuickSearch] = useState("");

  const handleSearch = (e) => {
    e.preventDefault();
    const q = quickSearch.trim().toLowerCase();
    if (!q) return;
    if (q.includes("qr") || q.includes("pass")) router.push("/qr-check");
    else if (q.includes("seedling") || q.includes("batch")) router.push("/seedlings");
    else if (q.includes("seed")) router.push("/seeds");
    else if (q.includes("scan") || q.includes("disease")) router.push("/ai/plant-scan");
    else if (q.includes("twin")) router.push("/digital-twin");
    else if (q.includes("ai") || q.includes("chat")) router.push("/assistant");
    else if (q.includes("about")) router.push("/about");
    else router.push("/marketplace");
  };

  return (
    <div className="flex min-h-screen bg-[#F7F9F7] text-[#17251D]">
      <RoleSidebar />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top header */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-[#E2E8E3] bg-white/95 px-3 backdrop-blur sm:h-16 sm:gap-3 sm:px-5">
          {/* Left: logo (mobile) + search */}
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Link
              href={ROLE_DEFAULT_HOME[role] || "/farmer"}
              className="flex shrink-0 items-center gap-1.5 font-bold text-[#0A5030] lg:hidden"
            >
              <Image
                src="/logo.svg"
                alt="KrishiNest-AI"
                width={100}
                height={30}
                className="h-[22px] w-[74px] object-contain object-left sm:h-[27px] sm:w-[90px]"
              />
            </Link>

            <form
              onSubmit={handleSearch}
              className="relative hidden min-w-0 flex-1 sm:block sm:max-w-xs md:max-w-sm lg:max-w-md"
            >
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={quickSearch}
                onChange={(e) => setQuickSearch(e.target.value)}
                placeholder="Jump to module…"
                aria-label="Jump to module"
                className="h-9 w-full rounded-[10px] border border-[#E2E8E3] bg-[#F7F9F7] pl-9 pr-3 text-sm text-[#17251D] placeholder:text-[#64748B] focus:border-[#0A5030] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0A5030]/20"
              />
            </form>
          </div>

          {/* Center: quick links (xl only) */}
          <nav aria-label="Header quick links" className="hidden xl:flex items-center gap-4 text-xs font-medium text-[#64748B]">
            <Link href="/about" className="whitespace-nowrap hover:text-[#0A5030] transition-colors">About Us</Link>
            <Link href="/marketplace" className="whitespace-nowrap hover:text-[#0A5030] transition-colors">Marketplace</Link>
          </nav>

          {/* Right: sync + lang + bell + user */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <SyncStatusBadge />
            <LanguageSwitcher compact />
            <NotificationBell />
            <Link
              href={isAuthenticated ? "/settings" : "/login"}
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#E2E8E3] bg-white px-2 text-xs font-medium text-[#17251D] hover:bg-[#F7F9F7] transition-colors sm:h-10 sm:px-3 sm:text-sm"
            >
              <UserCircle2 className="h-4 w-4 text-[#0A5030]" aria-hidden="true" />
              <span className="hidden max-w-[120px] truncate md:inline">
                {authLoading ? (
                  <Skeleton className="h-3.5 w-16" />
                ) : isAuthenticated ? (
                  user?.display_name || email || "Account"
                ) : (
                  ROLE_LABELS[role]
                )}
              </span>
            </Link>
            <MobileNav />
          </div>
        </header>

        <main className="mx-auto w-full min-w-0 max-w-[1440px] flex-1 px-4 py-5 sm:px-6 sm:py-6 lg:px-8 lg:py-8">
          {authLoading ? <PageLoading /> : children}
        </main>

        
      </div>

    </div>
  );
}
