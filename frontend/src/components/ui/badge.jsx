import * as React from "react";
import { cva } from "class-variance-authority";
import { cn } from "@/lib/utils";
const badgeVariants = cva("inline-flex items-center gap-1 rounded-[8px] border px-2.5 py-0.5 text-xs font-medium transition-colors", {
    variants: {
        variant: {
            default: "border-transparent bg-[#DCEEE3] text-[#063820]",
            primary: "border-transparent bg-[#0A5030] text-white",
            outline: "border-[#E2E8E3] bg-white text-[#17251D]",
            muted: "border-[#E2E8E3] bg-[#F7F9F7] text-[#64748B]",
            warning: "border-amber-200 bg-amber-50 text-amber-800",
            danger: "border-red-200 bg-red-50 text-[#B42318]",
        },
    },
    defaultVariants: {
        variant: "default",
    },
});
function Badge({ className, variant, ...props }) {
    return <span className={cn(badgeVariants({ variant }), className)} {...props}/>;
}
export { Badge, badgeVariants };
