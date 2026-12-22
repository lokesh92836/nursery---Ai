import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva } from "class-variance-authority";
import { cn } from "@/lib/utils";
const buttonVariants = cva("inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[10px] text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A5030] focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 min-h-[40px]", {
    variants: {
        variant: {
            default: "bg-[#0A5030] text-white hover:bg-[#12633E]",
            dark: "bg-[#063820] text-white hover:bg-[#0A5030]",
            secondary: "bg-[#DCEEE3] text-[#063820] hover:bg-[#CCE6D5]",
            outline: "border border-[#E2E8E3] bg-white text-[#17251D] hover:bg-[#F7F9F7]",
            ghost: "text-[#17251D] hover:bg-[#DCEEE3]/60 hover:text-[#063820]",
            destructive: "bg-[#B42318] text-white hover:bg-[#911C13]",
        },
        size: {
            default: "h-10 px-4 py-2",
            sm: "h-9 px-3 text-xs rounded-[8px]",
            lg: "h-11 px-6 text-base min-h-[44px]",
            icon: "h-10 w-10 min-w-[44px] min-h-[44px]",
        },
    },
    defaultVariants: {
        variant: "default",
        size: "default",
    },
});
const Button = React.forwardRef(({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (<Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props}/>);
});
Button.displayName = "Button";
export { Button, buttonVariants };
