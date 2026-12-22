"use client";

import { AlertCircle, Inbox, RefreshCw, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton, SkeletonText } from "@/components/ui/skeleton";

export function EmptyState({ icon: Icon = Inbox, title, description, action }) {
  return (
    <Card>
      <CardContent className="flex flex-col items-center justify-center py-12 text-center">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-[12px] bg-[#DCEEE3] text-[#0A5030]">
          <Icon className="h-6 w-6" aria-hidden="true" />
        </div>
        <h3 className="text-base font-medium text-[#17251D]">{title}</h3>
        <p className="mt-1 max-w-md text-sm text-[#64748B]">{description}</p>
        {action && <div className="mt-4">{action}</div>}
      </CardContent>
    </Card>
  );
}

export function ErrorState({ title = "Unable to load data", message, onRetry }) {
  return (
    <Card className="border-red-200 bg-red-50/40">
      <CardContent className="flex flex-col items-start justify-between gap-4 p-5 sm:flex-row sm:items-center">
        <div className="flex items-start gap-3">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#B42318]" aria-hidden="true" />
          <div>
            <h3 className="text-sm font-medium text-[#17251D]">{title}</h3>
            <p className="mt-0.5 text-sm text-[#64748B]">{message}</p>
          </div>
        </div>
        {onRetry && (
          <Button variant="outline" size="sm" onClick={onRetry}>
            <RefreshCw className="h-4 w-4" />
            Retry
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

export function PermissionDeniedState({ requiredRole }) {
  return (
    <Card className="border-amber-200 bg-amber-50/40">
      <CardContent className="flex flex-col items-center justify-center py-12 text-center">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-[12px] bg-amber-100 text-amber-800">
          <ShieldAlert className="h-6 w-6" aria-hidden="true" />
        </div>
        <h3 className="text-base font-medium text-[#17251D]">Permission required</h3>
        <p className="mt-1 max-w-md text-sm text-[#64748B]">
          {requiredRole
            ? `This module is restricted to ${requiredRole}. Switch role preview or sign in with an authorized account.`
            : "Your current role does not have access to this workspace."}
        </p>
      </CardContent>
    </Card>
  );
}

export function DashboardSkeleton() {
  return (
    <div className="space-y-6" aria-label="Loading workspace">
      <div className="flex flex-col gap-2 border-b border-[#E2E8E3] pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-2">
          <Skeleton className="h-3.5 w-32" />
          <Skeleton className="h-7 w-64" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
        <Skeleton className="h-10 w-36 rounded-[10px]" />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Card key={i} className="p-5 space-y-3">
            <div className="flex items-center justify-between">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-9 w-9 rounded-[10px]" />
            </div>
            <Skeleton className="h-7 w-20" />
            <Skeleton className="h-3 w-32" />
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="p-5 space-y-4 lg:col-span-2">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-64 w-full rounded-[10px]" />
        </Card>
        <Card className="p-5 space-y-4">
          <Skeleton className="h-5 w-36" />
          <SkeletonText lines={5} />
          <Skeleton className="h-10 w-full rounded-[10px]" />
        </Card>
      </div>
    </div>
  );
}

export function TableSkeleton({ rows = 5 }) {
  return (
    <Card className="overflow-hidden p-4 space-y-3" aria-label="Loading table">
      <div className="grid grid-cols-4 gap-4 border-b border-[#E2E8E3] pb-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-3.5 w-24" />
        ))}
      </div>
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="grid grid-cols-4 gap-4 py-2">
          {Array.from({ length: 4 }).map((_, c) => (
            <Skeleton key={c} className="h-4 w-full" />
          ))}
        </div>
      ))}
    </Card>
  );
}

export function CardGridSkeleton({ count = 6 }) {
  return (
    <div
      className="grid gap-4 md:grid-cols-2 lg:grid-cols-3"
      aria-label="Loading cards"
    >
      {Array.from({ length: count }).map((_, i) => (
        <Card key={i} className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <Skeleton className="h-10 w-10 rounded-[10px]" />
            <Skeleton className="h-5 w-20 rounded-[8px]" />
          </div>
          <Skeleton className="h-5 w-3/4" />
          <SkeletonText lines={2} />
          <div className="flex gap-2 pt-1">
            <Skeleton className="h-9 flex-1 rounded-[10px]" />
            <Skeleton className="h-9 w-16 rounded-[10px]" />
          </div>
        </Card>
      ))}
    </div>
  );
}
