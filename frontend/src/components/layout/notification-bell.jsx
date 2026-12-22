"use client";
import Link from "next/link";
import { useNotifications } from "@/features/notifications/notification-context";
import { Bell } from "lucide-react";
export function NotificationBell() {
    const { notifications, seen } = useNotifications();
    const unreadCount = notifications.filter(item => !seen.includes(item.id)).length;
    return (<Link href="/notifications" className="relative inline-flex h-10 w-10 items-center justify-center rounded-[10px] border border-[#E2E8E3] bg-white text-[#17251D] transition-colors hover:bg-[#F7F9F7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A5030]" aria-label={`Notifications (${unreadCount} unread)`}>
      <Bell className="h-4 w-4" aria-hidden="true"/>
      {unreadCount > 0 && (<span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#0A5030] px-1 text-[10px] font-medium text-white">
          {unreadCount > 99 ? "99+" : unreadCount}
        </span>)}
    </Link>);
}
