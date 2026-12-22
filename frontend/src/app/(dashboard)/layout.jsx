import { NotificationProvider } from "@/features/notifications/notification-context";
import { AppShell } from "@/components/layout/app-shell";
export default function DashboardLayout({ children, }) {
    return <NotificationProvider><AppShell>{children}</AppShell></NotificationProvider>;
}
