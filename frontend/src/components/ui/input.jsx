import * as React from "react";
import { cn } from "@/lib/utils";
const Input = React.forwardRef(({ className, type, ...props }, ref) => {
    return (<input type={type} className={cn("flex h-11 w-full rounded-[10px] border border-[#E2E8E3] bg-white px-3.5 py-2 text-sm font-normal text-[#17251D] placeholder:text-[#64748B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A5030] focus-visible:border-[#0A5030] disabled:cursor-not-allowed disabled:bg-[#F7F9F7] disabled:opacity-60", className)} ref={ref} {...props}/>);
});
Input.displayName = "Input";
export { Input };
