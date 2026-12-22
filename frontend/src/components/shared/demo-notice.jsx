import { Info } from "lucide-react";
import { Badge } from "@/components/ui/badge";

export function DemoModuleNotice({
  moduleName,
  backendStatus = "FastAPI Phase 1 (Auth, Users, Files, Health) is live; domain endpoints for this module are awaiting backend implementation.",
}) {
  return (
    <div
      role="status"
      className="flex flex-col gap-2 rounded-[10px] border border-[#E2E8E3] bg-[#DCEEE3]/45 px-3 py-3 text-sm text-[#17251D] sm:flex-row sm:items-start sm:justify-between sm:px-4"
    >
      <div className="flex min-w-0 items-start gap-2">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#0A5030]" aria-hidden="true" />
        <div className="min-w-0">
          <span className="font-medium">{moduleName}</span>
          <span className="text-xs text-[#64748B] sm:text-sm"> — {backendStatus}</span>
        </div>
      </div>
      <Badge variant="outline" className="w-fit shrink-0 bg-white">
        Demo Preview Data
      </Badge>
    </div>
  );
}
