"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/features/auth/auth-context";
import { apiClient } from "@/lib/api-client";

export default function FarmerLayout({ children }) {
  const { isAuthenticated, isLoading, role, uid } = useAuth();
  const [access, setAccess] = useState({ status: "loading" });
  useEffect(() => {
    let active = true;
    if (isLoading) return () => { active = false; };
    if (!isAuthenticated || role !== "farmer") { setAccess({ status: "denied" }); return () => { active = false; }; }
    setAccess({ status: "loading" });
    apiClient.farmerAccess().then(() => { if (active) setAccess({ status: "allowed", uid }); }).catch(error => { if (active) setAccess({ status: error.status === 401 || error.status === 403 ? "denied" : "error", uid }); });
    return () => { active = false; };
  }, [isLoading, isAuthenticated, role, uid]);
  if (isLoading || (isAuthenticated && role === "farmer" && (access.status === "loading" || access.uid !== uid))) return <p role="status">Checking farmer access...</p>;
  if (!isAuthenticated || role !== "farmer" || access.status === "denied") return <p role="alert">Farmer access requires a farmer account. <Link className="underline" href="/login">Sign in</Link></p>;
  if (access.status === "error") return <p role="alert">Unable to verify farmer access. Please check your connection and reload.</p>;
  return children;
}
