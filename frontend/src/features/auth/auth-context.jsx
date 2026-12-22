"use client";
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { apiClient, ApiError, getStoredTokens, setStoredTokens, } from "@/lib/api-client";
const AuthContext = createContext(undefined);
const PREVIEW_ROLE_KEY = "krishinest_ai_preview_role";
export function AuthProvider({ children }) {
    const queryClient = useQueryClient();
    const [user, setUser] = useState(null);
    const [tokens, setTokens] = useState(null);
    const [role, setRole] = useState("farmer");
    const [previewRole, setPreviewRoleState] = useState(null);
    const [isLoading, setIsLoading] = useState(true);
    const [backendError, setBackendError] = useState(null);
    const sessionVersion = useRef(0);
    const loadSession = useCallback(async (throwOnError = false) => {
        const version = sessionVersion.current;
        const stored = getStoredTokens();
        if (!stored?.id_token) {
            setTokens(null);
            setUser(null);
            setIsLoading(false);
            return;
        }
        try {
            const [me, profile] = await Promise.all([apiClient.authMe(), apiClient.getMyProfile()]);
            if (version !== sessionVersion.current || getStoredTokens()?.uid !== me.uid) {
                if (throwOnError) throw new ApiError(401, "session_changed", "Your session has changed. Please sign in again.");
                return;
            }
            setRole(me.role || "farmer");
            setUser(profile);
            setTokens(getStoredTokens());
            setBackendError(null);
            return me;
        }
        catch (err) {
            if (version !== sessionVersion.current) {
                if (throwOnError) throw new ApiError(401, "session_changed", "Your session has changed. Please sign in again.");
                return;
            }
            setTokens(null);
            setUser(null);
            if (err instanceof ApiError && err.code !== "session_changed" && (err.status === 401 || err.code === "account_disabled")) {
                setStoredTokens(null);
            }
            else if (err instanceof Error) {
                setBackendError(err.message);
            }
            if (throwOnError) throw err;
        }
        finally {
            if (version === sessionVersion.current) setIsLoading(false);
        }
    }, []);
    useEffect(() => {
        try {
            const savedPreview = window.localStorage.getItem(PREVIEW_ROLE_KEY);
            if (savedPreview)
                setPreviewRoleState(savedPreview);
        }
        catch {
            // ignore
        }
        void loadSession();
    }, [loadSession]);
    useEffect(() => {
        const cleared = () => {
            if (getStoredTokens()?.id_token) return;
            sessionVersion.current += 1;
            setTokens(null); setUser(null); setRole("farmer"); setIsLoading(false);
        };
        const storageChanged = (event) => {
            if (event.key !== "krishinest_ai_auth_tokens") return;
            let oldUid = null, newUid = null;
            try { oldUid = JSON.parse(event.oldValue || "null")?.uid || null; } catch {}
            try { newUid = JSON.parse(event.newValue || "null")?.uid || null; } catch {}
            if (oldUid === newUid) return; // Token refresh for the same account.
            sessionVersion.current += 1;
            queryClient.clear();
            if (typeof window !== "undefined") window.dispatchEvent(new Event("krishinest:session-cleared"));
            setTokens(null); setUser(null); setRole("farmer");
            if (newUid) {
                setIsLoading(true);
                void loadSession();
            } else {
                setIsLoading(false);
            }
        };
        window.addEventListener("krishinest:session-cleared", cleared);
        window.addEventListener("storage", storageChanged);
        return () => { window.removeEventListener("krishinest:session-cleared", cleared); window.removeEventListener("storage", storageChanged); };
    }, [loadSession, queryClient]);
    const setPreviewRole = (nextRole) => {
        setPreviewRoleState(nextRole);
        try {
            if (nextRole) {
                window.localStorage.setItem(PREVIEW_ROLE_KEY, nextRole);
            }
            else {
                window.localStorage.removeItem(PREVIEW_ROLE_KEY);
            }
        }
        catch {
            // ignore
        }
    };
    const login = async (email, password) => {
        const version = ++sessionVersion.current;
        const res = await apiClient.login({ email, password });
        if (version !== sessionVersion.current) throw new ApiError(401, "session_changed", "Your session has changed. Please sign in again.");
        queryClient.clear();
        if (typeof window !== "undefined") window.dispatchEvent(new Event("krishinest:session-cleared"));
        setStoredTokens(res);
        setPreviewRole(null);
        try { return await loadSession(true); }
        catch (err) { if (version === sessionVersion.current && getStoredTokens()?.uid === res.uid) setStoredTokens(null); throw err; }
    };
    const register = async (email, password, displayName, role = "farmer", nurseryDetails = undefined) => {
        const version = ++sessionVersion.current;
        const res = await apiClient.register({
            email,
            password,
            ...(displayName ? { display_name: displayName } : {}),
            role,
            ...(nurseryDetails ? { nursery_details: nurseryDetails } : {}),
        });
        if (version !== sessionVersion.current) throw new ApiError(401, "session_changed", "Your session has changed. Please sign in again.");
        queryClient.clear();
        if (typeof window !== "undefined") window.dispatchEvent(new Event("krishinest:session-cleared"));
        setStoredTokens(res);
        setPreviewRole(null);
        try { return await loadSession(true); }
        catch (err) { if (version === sessionVersion.current && getStoredTokens()?.uid === res.uid) setStoredTokens(null); throw err; }
    };
    const logout = () => {
        sessionVersion.current += 1;
        queryClient.clear();
        setStoredTokens(null);
        setTokens(null);
        setUser(null);
        setRole("farmer");
        setIsLoading(false);
    };
    const effectiveRole = tokens?.id_token ? role : previewRole ?? "farmer";
    return (<AuthContext.Provider value={{
            isAuthenticated: Boolean(tokens?.id_token),
            isLoading,
            role: effectiveRole,
            user,
            uid: user?.uid ?? tokens?.uid ?? null,
            email: user?.email ?? tokens?.email ?? null,
            previewRole,
            setPreviewRole,
            login,
            register,
            logout,
            refreshProfile: loadSession,
            backendError,
        }}>
      {children}
    </AuthContext.Provider>);
}
export function useAuth() {
    const ctx = useContext(AuthContext);
    if (!ctx) {
        throw new Error("useAuth must be used within AuthProvider");
    }
    return ctx;
}
