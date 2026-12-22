"use client";
import { QueryClient } from "@tanstack/react-query";

export { QUERY_KEYS, invalidateDomainQueries } from "./domain-queries";

export function makeQueryClient() {
    return new QueryClient({
        defaultOptions: {
            queries: {
                staleTime: 30 * 1000,
                retry: 1,
                refetchOnWindowFocus: false,
            },
        },
    });
}
