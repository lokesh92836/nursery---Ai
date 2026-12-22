"use client";
import { useEffect, useState } from "react";
import { apiClient } from "@/lib/api-client";
import { useAuth } from "@/features/auth/auth-context";

export function useFarmerFields() {
  const { isAuthenticated, isLoading, role, uid } = useAuth();
  const [result, setResult] = useState({ status: "loading", fields: [], crops: [], uid: null });
  useEffect(() => {
    let active = true;
    if (isLoading) return () => { active = false; };
    if (!isAuthenticated || role !== "farmer") { setResult({ status: "unavailable", fields: [], crops: [], uid }); return () => { active = false; }; }
    setResult({ status: "loading", fields: [], crops: [], uid });
    Promise.all([apiClient.listFarmerFields(), apiClient.listFarmerCrops()])
      .then(([fields, crops]) => { if (active) setResult({ status: "ready", fields, crops, uid }); })
      .catch(error => { if (active) setResult({ status: "error", fields: [], crops: [], message: error.message, uid }); });
    return () => { active = false; };
  }, [isAuthenticated, isLoading, role, uid]);
  if (isLoading || (isAuthenticated && role === "farmer" && result.uid !== uid)) return { status: "loading", fields: [], crops: [] };
  return result;
}

export function suggestionData(fields, crops = []) {
  return {
    lands: fields.map(field => ({ waterSource: field.water_source, soilValues: field.soil_notes ? { report: field.soil_notes } : {} })),
    crops,
  };
}
