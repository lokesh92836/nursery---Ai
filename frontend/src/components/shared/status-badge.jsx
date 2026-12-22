import { CheckCircle2, AlertTriangle, XCircle, Clock, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
export function StatusBadge({ label, tone = "neutral", className, }) {
    const variant = tone === "success"
        ? "default"
        : tone === "warning"
            ? "warning"
            : tone === "danger"
                ? "danger"
                : tone === "info"
                    ? "primary"
                    : "muted";
    const Icon = tone === "success"
        ? CheckCircle2
        : tone === "warning"
            ? AlertTriangle
            : tone === "danger"
                ? XCircle
                : tone === "info"
                    ? ShieldCheck
                    : Clock;
    return (<Badge variant={variant} className={className}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true"/>
      <span>{label}</span>
    </Badge>);
}
