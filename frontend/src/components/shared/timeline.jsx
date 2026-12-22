import { Calendar, Droplets, Ruler, Leaf } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
export function Timeline({ entries }) {
    return (<div className="relative space-y-4 pl-6 before:absolute before:bottom-2 before:left-2.5 before:top-2 before:w-px before:bg-[#E2E8E3]">
      {entries.map((entry) => (<div key={entry.id} className="relative">
          <span className="absolute -left-[22px] top-4 h-3 w-3 rounded-full border-2 border-white bg-[#0A5030]" aria-hidden="true"/>
          <Card>
            <CardContent className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs text-[#64748B]">
                  <Calendar className="h-3.5 w-3.5 text-[#0A5030]"/>
                  <span className="font-medium text-[#17251D]">{entry.date}</span>
                </div>
                <Badge variant="default">{entry.stage}</Badge>
              </div>
              <p className="mt-2 text-sm text-[#17251D]">{entry.notes}</p>
              <div className="mt-3 flex flex-wrap gap-3 text-xs text-[#64748B]">
                <span className="inline-flex items-center gap-1 rounded-[8px] bg-[#F7F9F7] px-2.5 py-1 border border-[#E2E8E3]">
                  <Ruler className="h-3.5 w-3.5 text-[#0A5030]"/>
                  Height: <strong className="font-medium text-[#17251D]">{entry.heightCm} cm</strong>
                </span>
                <span className="inline-flex items-center gap-1 rounded-[8px] bg-[#F7F9F7] px-2.5 py-1 border border-[#E2E8E3]">
                  <Leaf className="h-3.5 w-3.5 text-[#0A5030]"/>
                  Leaves: <strong className="font-medium text-[#17251D]">{entry.leafCount}</strong>
                </span>
                <span className="inline-flex items-center gap-1 rounded-[8px] bg-[#F7F9F7] px-2.5 py-1 border border-[#E2E8E3]">
                  <Droplets className="h-3.5 w-3.5 text-[#0A5030]"/>
                  {entry.irrigationNote}
                </span>
              </div>
            </CardContent>
          </Card>
        </div>))}
    </div>);
}
