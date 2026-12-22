"use client";
import React, { useState } from "react";
import dynamic from "next/dynamic";
import { QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "framer-motion";
import { makeQueryClient } from "@/lib/query-client";
import { LanguageProvider } from "@/features/i18n/language-context";
import { AuthProvider } from "@/features/auth/auth-context";
import { LowBandwidthProvider } from "@/features/settings/low-bandwidth";
import { OfflineProvider } from "@/features/offline/offline-context";
import { PwaManager } from "@/components/pwa/pwa-manager";
const AssistantWidget = dynamic(
  () => import("@/features/assistant/assistant-widget").then((mod) => mod.AssistantWidget),
  { ssr: false }
);
export function Providers({ children }) {
    const [queryClient] = useState(() => makeQueryClient());
    return (<QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion="user">
        <LanguageProvider>
          <LowBandwidthProvider>
            <AuthProvider>
              <OfflineProvider>
                <PwaManager />
                {children}
                <AssistantWidget />
              </OfflineProvider>
            </AuthProvider>
          </LowBandwidthProvider>
        </LanguageProvider>
      </MotionConfig>
    </QueryClientProvider>);
}
