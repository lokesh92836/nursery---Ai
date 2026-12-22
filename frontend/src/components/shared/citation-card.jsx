import { FileText } from "lucide-react";
export function CitationCard({ sourceTitle, excerpt, category, }) {
    return (<div className="rounded-[10px] border border-[#E2E8E3] bg-[#F7F9F7] p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-medium text-[#0A5030]">
          <FileText className="h-3.5 w-3.5" aria-hidden="true"/>
          {sourceTitle}
        </span>
        <span className="rounded-[6px] bg-[#DCEEE3] px-2 py-0.5 font-medium text-[#063820]">
          {category}
        </span>
      </div>
      <p className="mt-1.5 text-[#64748B]">{excerpt}</p>
    </div>);
}
