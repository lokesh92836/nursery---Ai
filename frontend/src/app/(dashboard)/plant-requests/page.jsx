"use client";

import { PlantRequestsPage } from "@/features/marketplace/plant-requests";
import { B2bRfqPanel } from "@/features/enterprise/b2b-rfq-panel";

export default function PlantRequestsRoute() {
  return (
    <div className="space-y-8">
      <PlantRequestsPage />
      <B2bRfqPanel />
    </div>
  );
}
