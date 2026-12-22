"use client";

import { motion } from "framer-motion";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export function StatCard({ label, value, hint, icon: Icon, trend, trendPositive = true, className }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
    >
      <Card className={cn("h-full", className)}>
        <CardContent className="p-4 sm:p-5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 space-y-1">
              <p className="truncate text-xs font-medium uppercase tracking-wide text-[#64748B]">
                {label}
              </p>
              <p className="font-stat text-xl font-medium text-[#17251D] tabular-nums sm:text-2xl">
                {value}
              </p>
            </div>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[#DCEEE3] text-[#0A5030] sm:h-10 sm:w-10">
              <Icon className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
            </div>
          </div>
          {(hint || trend) && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-xs">
              {trend && (
                <span className={cn("font-medium", trendPositive ? "text-[#0A5030]" : "text-[#B42318]")}>
                  {trend}
                </span>
              )}
              {hint && <span className="text-[#64748B]">{hint}</span>}
            </div>
          )}
        </CardContent>
      </Card>
    </motion.div>
  );
}
