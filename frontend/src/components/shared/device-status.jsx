import { Cpu, Radio, CheckCircle2, Clock, AlertTriangle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
export function DeviceStatusBadge({ online, simulated, }) {
    return (<div className="flex flex-wrap items-center gap-1.5">
      <Badge variant={online ? "default" : "danger"}>
        <Cpu className="h-3 w-3" aria-hidden="true"/>
        <span>{online ? "Online" : "Offline"}</span>
      </Badge>
      {simulated !== undefined && (<Badge variant={simulated ? "warning" : "primary"}>
          <Radio className="h-3 w-3" aria-hidden="true"/>
          <span>{simulated ? "Simulated" : "Live Telemetry"}</span>
        </Badge>)}
    </div>);
}
export function CommandStatusBadge({ status, }) {
    if (status === "acknowledged") {
        return (<Badge variant="default">
        <CheckCircle2 className="h-3 w-3"/>
        Acknowledged
      </Badge>);
    }
    if (status === "pending") {
        return (<Badge variant="warning">
        <Clock className="h-3 w-3"/>
        Pending ACK
      </Badge>);
    }
    return (<Badge variant="danger">
      <AlertTriangle className="h-3 w-3"/>
      {status === "timed_out" ? "Timed out" : "Failed"}
    </Badge>);
}
