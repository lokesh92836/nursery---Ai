"use client";
import { CheckCircle2, ExternalLink } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LAST_REVIEWED, LINK_GROUPS, RESOURCES, SCHEMES, WATER_NOTE, WATER_RESOURCES } from "./resources";
import { getSuggestions } from "./suggestions";
import { useFarmerFields, suggestionData } from "./use-farmer-fields";
import { formatArea } from "./land-geometry";
import Link from "next/link";

const CATEGORY_COLORS = {
  "Income Support":                "bg-green-100 text-green-800",
  "Crop Insurance":                "bg-blue-100 text-blue-800",
  "Agricultural Credit":           "bg-purple-100 text-purple-800",
  "Soil & Inputs":                 "bg-yellow-100 text-yellow-800",
  "Irrigation":                    "bg-cyan-100 text-cyan-800",
  "Market Access":                 "bg-orange-100 text-orange-800",
  "Infrastructure & Entrepreneurship": "bg-rose-100 text-rose-800",
  "Seeds & Inputs":                "bg-lime-100 text-lime-800",
  "Horticulture":                  "bg-pink-100 text-pink-800",
  "Training & Extension":          "bg-indigo-100 text-indigo-800",
  "Organic Farming":               "bg-emerald-100 text-emerald-800",
  "State Scheme – AP":             "bg-amber-100 text-amber-800",
};

function SchemeCard({ id, reasons }) {
  const item = RESOURCES[id];
  const categoryColor = CATEGORY_COLORS[item.category] || "bg-slate-100 text-slate-700";
  return (
    <Card className="flex flex-col">
      <CardHeader className="pb-2 space-y-2">
        {item.category && (
          <span className={`inline-block w-fit rounded-full px-2.5 py-0.5 text-xs font-medium ${categoryColor}`}>
            {item.category}
          </span>
        )}
        <CardTitle className="text-base leading-snug">{item.name}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm flex-1">
        <p className="text-slate-700">{item.benefit}</p>

        {item.eligibility?.length > 0 && (
          <div className="space-y-1">
            <p className="font-semibold text-slate-800">Eligibility</p>
            <ul className="space-y-1">
              {item.eligibility.map((point, i) => (
                <li key={i} className="flex items-start gap-2 text-slate-600">
                  <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-[#0A5030]" />
                  {point}
                </li>
              ))}
            </ul>
          </div>
        )}

        {item.prepare && (
          <p className="text-slate-600">
            <span className="font-semibold text-slate-800">Documents needed: </span>
            {item.prepare}
          </p>
        )}

        {reasons && (
          <p className="rounded-md bg-green-50 border border-green-200 px-3 py-2 text-xs text-green-800">
            {reasons.join(" ")}
          </p>
        )}

        <div className="mt-auto flex flex-wrap gap-2 pt-1">
          {item.apply_url && (
            <a
              href={item.apply_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0A5030] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0d6b3f] transition-colors"
            >
              Apply / Register <ExternalLink size={12} />
            </a>
          )}
          {item.url && item.url !== item.apply_url && (
            <a
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium text-[#0A5030] underline"
            >
              Official site <ExternalLink size={12} />
            </a>
          )}
          {!item.apply_url && item.url && (
            <a
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium text-[#0A5030] underline"
            >
              Official site <ExternalLink size={12} />
            </a>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

// Simple card for non-scheme resources (water, links)
function ResourceCard({ id, reasons }) {
  const item = RESOURCES[id];
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">{item.name}</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p>{item.benefit}</p>
        {reasons && <p className="text-[#64748B]">{reasons.join(" ")}</p>}
        <a href={item.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-[#0A5030] underline">
          Official site <ExternalLink size={14} />
        </a>
      </CardContent>
    </Card>
  );
}

export function Suggestions() {
  const records = useFarmerFields();
  return <SuggestionsContent records={records} />;
}

function SuggestionsContent({ records }) {
  const suggestions = records.status === "ready"
    ? getSuggestions(suggestionData(records.fields, records.crops))
    : [];
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-bold">Suggested for you</h2>
      <p className="text-sm text-slate-600">Rule-based suggestions from your saved data — not AI, not an eligibility check. Verify on the official site.</p>
      {records.status === "loading" ? <p role="status" className="text-sm">Loading saved fields...</p>
        : records.status === "error" ? <p role="alert" className="text-sm text-red-700">Suggestions unavailable: {records.message}</p>
        : suggestions.length
          ? <div className="grid gap-4 md:grid-cols-2">{suggestions.map(s => <SchemeCard key={s.id} id={s.id} reasons={s.reasons} />)}</div>
          : <p className="text-sm text-slate-600">No matching suggestions from your saved data. <Link className="underline" href="/farms">Add a field</Link>.</p>}
      <p className="text-xs text-slate-500">State, plant health and weather alert records are not yet connected.</p>
    </section>
  );
}

export function FarmerResources({ page }) {
  const records = useFarmerFields();
  const title = { water: "Water & Borewell", schemes: "Government Schemes", links: "Useful Links", plants: "My Plants" }[page];

  return (
    <div className="space-y-8">
      <PageHeader title={title} breadcrumbs={[{ label: "Dashboard", href: "/farmer" }, { label: title }]} />

      {page === "water" && <>
        <section className="space-y-3">
          <h2 className="text-lg font-bold">Your lands and water sources</h2>
          {records.status === "loading" ? <p role="status">Loading fields...</p>
            : records.status === "error" ? <p role="alert" className="text-red-700">{records.message}</p>
            : records.fields.length
              ? <div className="grid gap-3 md:grid-cols-2">{records.fields.map(field => (
                  <div key={field.id} className="rounded-xl border bg-white p-4">
                    <strong>{field.name}</strong>
                    <p className="text-sm text-slate-600">{field.water_source} · {formatArea(field.area_m2)}</p>
                  </div>
                ))}</div>
              : <p className="text-sm text-slate-600">No saved fields. <Link href="/farms" className="underline">Add land</Link>.</p>}
        </section>
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">{WATER_NOTE}</p>
        <div className="grid gap-3 md:grid-cols-2">{WATER_RESOURCES.map(id => <ResourceCard key={id} id={id} />)}</div>
      </>}

      {page === "schemes" && <>
        <p className="text-sm text-slate-600">
          Central and state government schemes for farmers. Last reviewed: {LAST_REVIEWED}.{" "}
          Always verify eligibility on the official site before applying.
        </p>

        {/* Personalised suggestions */}
        {records.status !== "unavailable" && (
          <section className="space-y-3">
            <h2 className="text-lg font-bold">Suggested for you</h2>
            <p className="text-sm text-slate-500">Based on your saved fields and crops — not an eligibility check.</p>
            {records.status === "loading"
              ? <p role="status" className="text-sm text-slate-500">Checking your saved fields and crops...</p>
              : records.status === "error"
                ? <p role="alert" className="text-sm text-red-700">Could not load your data: {records.message}</p>
                : (() => {
                    const suggestions = getSuggestions(suggestionData(records.fields, records.crops));
                    return suggestions.length
                      ? <div className="grid gap-4 md:grid-cols-2">{suggestions.map(s => <SchemeCard key={s.id} id={s.id} reasons={s.reasons} />)}</div>
                      : <p className="text-sm text-slate-600">
                          Save your fields and crops to get personalised suggestions.{" "}
                          <Link href="/farms" className="underline">Add a field</Link>.
                        </p>;
                  })()}
          </section>
        )}

        {/* Full directory */}
        <section className="space-y-3">
          <h2 className="text-lg font-bold">All schemes</h2>
          <div className="grid gap-4 md:grid-cols-2">
            {SCHEMES.map(id => <SchemeCard key={id} id={id} />)}
          </div>
        </section>

        <p className="text-sm text-slate-500">
          Andhra Pradesh farmers:{" "}
          <a href={RESOURCES.annadata.url} target="_blank" rel="noopener noreferrer" className="underline text-[#0A5030]">
            Annadata Sukhibhava (AP)
          </a>
        </p>
      </>}

      {page === "links" && Object.entries(LINK_GROUPS).map(([group, ids]) => (
        <section key={group} className="space-y-3">
          <h2 className="text-lg font-bold">{group}</h2>
          <div className="grid gap-3 md:grid-cols-2">{ids.map(id => <ResourceCard key={id} id={id} />)}</div>
        </section>
      ))}

      {page === "plants" && (
        records.status === "loading" ? <p role="status">Loading crop history...</p>
          : records.status === "error" ? <p role="alert" className="text-red-700">{records.message}</p>
          : <section className="space-y-3">
              {(() => {
                const items = records.fields.flatMap(field =>
                  (field.crops ?? []).map((crop, i) => (
                    <div key={`${field.id}-${i}`} className="rounded-xl border bg-white p-4">
                      <strong>{crop.crop}{crop.variety ? ` · ${crop.variety}` : ""}</strong>
                      <p className="text-sm text-slate-600">{field.name} · {crop.plot} · {crop.season} · {crop.result || "Status not recorded"}</p>
                    </div>
                  ))
                );
                return items.length
                  ? items
                  : <p className="text-sm text-slate-600">No crop history yet. <Link href="/farms" className="underline">Record planting on a field</Link>.</p>;
              })()}
            </section>
      )}

      {page !== "schemes" && <SuggestionsContent records={records} />}
    </div>
  );
}
