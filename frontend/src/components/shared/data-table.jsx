"use client";
import React from "react";
import { Card } from "@/components/ui/card";
export function DataTable({ data, columns, keyExtractor, emptyMessage = "No records found.", mobileCard, }) {
    if (data.length === 0) {
        return (<Card className="p-8 text-center text-sm text-[#64748B]">
        {emptyMessage}
      </Card>);
    }
    return (<>
      {mobileCard && (<div className="space-y-3 md:hidden">
          {data.map((row) => (<Card key={keyExtractor(row)} className="p-4">
              {mobileCard(row)}
            </Card>))}
        </div>)}

      <Card className={mobileCard ? "hidden overflow-hidden md:block" : "overflow-hidden"}>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm font-normal">
            <thead>
              <tr className="border-b border-[#E2E8E3] bg-[#F7F9F7]">
                {columns.map((col) => (<th key={col.key} className={`px-4 py-3 text-xs font-medium uppercase tracking-wide text-[#64748B] ${col.className ?? ""}`}>
                    {col.header}
                  </th>))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8E3]">
              {data.map((row) => (<tr key={keyExtractor(row)} className="transition-colors hover:bg-[#F7F9F7]/70">
                  {columns.map((col) => (<td key={col.key} className={`px-4 py-3.5 text-[#17251D] ${col.className ?? ""}`}>
                      {col.cell(row)}
                    </td>))}
                </tr>))}
            </tbody>
          </table>
        </div>
      </Card>
    </>);
}
