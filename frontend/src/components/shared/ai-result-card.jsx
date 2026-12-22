import { AlertTriangle, Sparkles, BookOpen } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
export function AIResultCard({ title, label, confidence, uncertaintyNote, evidence, guidance, modelSource, }) {
    return (<Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-medium text-[#0A5030]">
            <Sparkles className="h-4 w-4" aria-hidden="true"/>
            <span>{modelSource}</span>
          </div>
          <CardTitle className="text-lg">{title}</CardTitle>
        </div>
        {confidence && <Badge variant="default">{confidence}</Badge>}
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="rounded-[10px] border border-[#E2E8E3] bg-[#F7F9F7] p-3.5">
          <p className="text-xs font-medium uppercase tracking-wide text-[#64748B]">
            Assessment
          </p>
          <p className="mt-1 text-base font-medium text-[#17251D]">{label}</p>
        </div>

        <div className="flex items-start gap-2.5 rounded-[10px] border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true"/>
          <span>{uncertaintyNote}</span>
        </div>

        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-[#64748B]">
            Observed evidence
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-[#17251D]">
            {evidence.map((item, idx) => (<li key={idx}>{item}</li>))}
          </ul>
        </div>

        <div className="rounded-[10px] border border-[#E2E8E3] bg-[#DCEEE3]/35 p-3.5">
          <p className="flex items-center gap-1.5 text-xs font-medium text-[#063820]">
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true"/>
            Recommended next steps
          </p>
          <p className="mt-1 text-sm text-[#17251D]">{guidance}</p>
        </div>
      </CardContent>
    </Card>);
}
