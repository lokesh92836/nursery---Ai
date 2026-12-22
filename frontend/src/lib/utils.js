import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
export function cn(...inputs) {
    return twMerge(clsx(inputs));
}
export function formatNumber(value) {
    return new Intl.NumberFormat("en-IN").format(value);
}
export function formatCurrency(value) {
    return new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        maximumFractionDigits: 0,
    }).format(value);
}
export function formatDate(value) {
    const d = typeof value === "string" ? new Date(value) : value;
    if (Number.isNaN(d.getTime()))
        return String(value);
    return d.toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
    });
}
