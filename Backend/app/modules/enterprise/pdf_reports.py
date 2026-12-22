from datetime import datetime, timezone

from app.core.pdf_branding import (
    KrishiNestPDF,
    clean_pdf_text,
    configure_unicode_font,
    draw_brand_header,
    draw_metric_cards,
    draw_section_heading,
    draw_styled_table,
    draw_two_column_cards,
)

ICFRE_IPCC_CARBON_FACTORS_KG_CO2_PER_YEAR = {
    "mango": 22.5,
    "guava": 16.0,
    "coconut": 24.0,
    "papaya": 8.5,
    "citrus": 14.0,
    "pomegranate": 13.5,
    "teak": 28.0,
    "bamboo": 30.0,
    "moringa": 15.0,
    "marigold": 0.4,
    "tomato": 0.6,
    "chilli": 0.5,
    "brinjal": 0.6,
}


def compute_carbon_estimate(
    *,
    nursery_name: str,
    delivered_batches: list[dict],
    default_survival_pct: float = 75.0,
) -> dict:
    rows = []
    total_plants = 0
    annual_kg_co2 = 0.0
    for item in delivered_batches:
        plants = int(item.get("plants") or 0)
        if plants <= 0 or item.get("is_sample"):
            continue
        crop = (item.get("crop") or "Horticulture Sapling").strip()
        survival_pct = float(item.get("survival_percent") if item.get("survival_percent") is not None else default_survival_pct)
        survival_ratio = max(0.0, min(1.0, survival_pct / 100.0))
        factor = ICFRE_IPCC_CARBON_FACTORS_KG_CO2_PER_YEAR.get(crop.casefold(), 4.5)
        surviving = round(plants * survival_ratio)
        yr_co2 = round(surviving * factor, 2)
        total_plants += plants
        annual_kg_co2 += yr_co2
        rows.append(
            {
                "crop": crop,
                "plants_dispatched": plants,
                "survival_percent_used": round(survival_pct, 1),
                "surviving_plants_est": surviving,
                "factor_kg_co2_per_plant_yr": factor,
                "annual_kg_co2_est": yr_co2,
            }
        )

    return {
        "nursery_name": nursery_name,
        "total_dispatched_plants": total_plants,
        "estimated_annual_kg_co2": round(annual_kg_co2, 2),
        "estimated_10yr_tonnes_co2": round(annual_kg_co2 * 10.0 / 1000.0, 3),
        "rows": rows,
        "is_estimate": True,
        "disclaimer": (
            "ESTIMATE ONLY: Carbon sequestration uses ICFRE/IPCC horticulture & agroforestry species baseline factors "
            "adjusted by logged farmer survival rate (or 75% conservative prior when unlogged). Not certified carbon credits."
        ),
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }


def build_traceability_report_pdf(*, nursery_name: str, batch: dict, seed_lot: dict | None, passport: dict | None, history: list[dict]) -> bytes:
    pdf = KrishiNestPDF(footer_note="KrishiNest AI — Horticulture Seed-to-Sale Traceability Packet")
    pdf.add_page()
    family, unicode_ok = configure_unicode_font(pdf)
    pdf.set_brand_font(family, unicode_ok)
    t = lambda v: clean_pdf_text(v, unicode_ok)
    w = pdf.w - pdf.l_margin - pdf.r_margin

    draw_brand_header(
        pdf,
        family,
        unicode_ok,
        doc_title="Horticulture Seed-to-Sale Traceability Report",
        subtitle=f"Nursery: {nursery_name}  |  Batch ID: {batch.get('id', '')}",
        badge="TRACEABILITY REPORT",
    )

    draw_metric_cards(
        pdf,
        family,
        unicode_ok,
        [
            ("Crop & Variety", f"{batch.get('crop', '-')} ({batch.get('variety', '-')})"[:24]),
            ("Growth Stage", str(batch.get("growth_stage") or "sown").upper()),
            ("Current Plants", f"{int(batch.get('plant_count') or 0):,}"),
            ("History Events", f"{len(history)} SHA-256"),
        ],
    )

    seed_lines = (
        [
            f"Supplier: {seed_lot.get('supplier') or 'Not recorded'}",
            f"Lot Number: {seed_lot.get('lot_number') or 'Not recorded'}",
            f"Lot Grade: {seed_lot.get('grade') or 'ungraded'}",
            f"Tested Germ %: {seed_lot.get('germination_rate') if seed_lot.get('germination_rate') is not None else 'N/A'}",
        ]
        if seed_lot
        else ["No linked nursery seed lot recorded for this batch.", "Provenance relies on batch sowing entries."]
    )

    draw_two_column_cards(
        pdf,
        family,
        unicode_ok,
        "Seedling Batch Metadata",
        [
            f"Crop: {batch.get('crop', '')}",
            f"Variety: {batch.get('variety', '') or 'Standard'}",
            f"Sowing Date: {batch.get('sowing_date', 'Not recorded')}",
            f"Section / Status: {batch.get('section', '-')} ({batch.get('status', 'active')})",
        ],
        "Source Seed Lot Provenance",
        seed_lines,
    )

    draw_section_heading(pdf, family, unicode_ok, "Digital Plant Passport & On-Chain Merkle Anchor")
    pdf.set_font(family, "", 9.2)
    if passport:
        anch = passport.get("anchoring") or {}
        pdf.multi_cell(w, 5.5, t(f"Passport Token: {passport.get('token')}  |  Status: {'REVOKED' if passport.get('revoked') else 'ACTIVE'}"), wrapmode="CHAR")
        pdf.multi_cell(w, 5.5, t(f"Passport SHA-256 Content Hash: {passport.get('content_hash', '')}"), wrapmode="CHAR")
        if anch.get("anchored"):
            pdf.set_text_color(10, 80, 48)
            pdf.multi_cell(
                w,
                5.5,
                t(f"Anchored On-Chain: {anch.get('network')}  |  Block #{anch.get('block_number')}  |  Proof Valid: {anch.get('proof_valid')}"),
                wrapmode="CHAR",
            )
            pdf.set_text_color(30, 41, 59)
            pdf.multi_cell(w, 5.2, t(f"Merkle Root: {anch.get('merkle_root')}"), wrapmode="CHAR")
            pdf.multi_cell(w, 5.2, t(f"Tx Hash: {anch.get('tx_hash')}"), wrapmode="CHAR")
        else:
            pdf.multi_cell(w, 5.5, t("Anchor Status: Pending Merkle batch anchoring."), wrapmode="CHAR")
    else:
        pdf.multi_cell(w, 5.5, t("No digital plant passport has been issued for this batch yet."), wrapmode="CHAR")
    pdf.ln(3)

    draw_section_heading(pdf, family, unicode_ok, f"Hash-Chained Batch Audit History ({len(history)} records)")
    hist_rows = []
    for item in history[:30]:
        cur = item.get("current") or {}
        hist_rows.append(
            [
                f"#{item.get('sequence', '-')}",
                str(item.get("changed_at", ""))[:19],
                str(cur.get("growth_stage") or "-"),
                f"{cur.get('plant_count', 0)}",
                f"{str(item.get('content_hash', ''))[:20]}...",
            ]
        )
    if hist_rows:
        draw_styled_table(
            pdf,
            family,
            unicode_ok,
            ["Seq", "Changed At", "Stage", "Plants", "SHA-256 Digest"],
            hist_rows,
            [w * 0.09, w * 0.27, w * 0.18, w * 0.14, w * 0.32],
        )
    else:
        pdf.set_font(family, "", 9.0)
        pdf.multi_cell(w, 5.5, t("No batch history entries recorded yet."), wrapmode="CHAR")

    return bytes(pdf.output())


def build_carbon_estimate_pdf(report: dict) -> bytes:
    pdf = KrishiNestPDF(footer_note="ESTIMATE ONLY — ICFRE/IPCC Research Factor Advisory (Not Certified Credits)")
    pdf.add_page()
    family, unicode_ok = configure_unicode_font(pdf)
    pdf.set_brand_font(family, unicode_ok)
    t = lambda v: clean_pdf_text(v, unicode_ok)
    w = pdf.w - pdf.l_margin - pdf.r_margin

    draw_brand_header(
        pdf,
        family,
        unicode_ok,
        doc_title="Orchard & Nursery Sapling Carbon Sequestration Estimate",
        subtitle=f"Nursery: {report.get('nursery_name', '')}  |  Generated: {str(report.get('generated_at', ''))[:10]}",
        badge="CARBON ESTIMATE",
        banner="ESTIMATE ONLY - ICFRE/IPCC RESEARCH FACTOR ADVISORY (NOT CERTIFIED CREDITS)",
    )

    draw_metric_cards(
        pdf,
        family,
        unicode_ok,
        [
            ("Dispatched Plants", f"{int(report.get('total_dispatched_plants') or 0):,}"),
            ("Annual Uptake Est.", f"{report.get('estimated_annual_kg_co2', 0)} kg/yr"),
            ("10-Yr Projection", f"{report.get('estimated_10yr_tonnes_co2', 0)} t CO2"),
            ("Crops Tracked", str(len(report.get("rows") or []))),
        ],
    )

    draw_section_heading(pdf, family, unicode_ok, "Crop / Species Carbon Breakdown")
    table_rows = [
        [
            str(r["crop"]),
            f"{r['plants_dispatched']:,}",
            f"{r['survival_percent_used']}% ({r['surviving_plants_est']:,})",
            f"{r['factor_kg_co2_per_plant_yr']} kg/yr",
            f"{r['annual_kg_co2_est']} kg",
        ]
        for r in report.get("rows", [])[:40]
    ]
    if table_rows:
        draw_styled_table(
            pdf,
            family,
            unicode_ok,
            ["Crop / Sapling", "Dispatched", "Survival Est.", "Factor", "Annual CO2"],
            table_rows,
            [w * 0.28, w * 0.17, w * 0.23, w * 0.16, w * 0.16],
        )
    else:
        pdf.set_font(family, "", 9.5)
        pdf.multi_cell(w, 6, t("No delivered non-sample plant batches recorded yet for carbon estimation."), wrapmode="CHAR")

    pdf.ln(2)
    pdf.set_font(family, "", 8.5)
    pdf.set_text_color(100, 116, 139)
    pdf.multi_cell(w, 5.0, t(report.get("disclaimer", "")), wrapmode="CHAR")
    return bytes(pdf.output())


def build_nursery_summary_pdf(
    *,
    nursery_name: str,
    location: str,
    verified: bool,
    sheds: list[dict],
    batches: list[dict],
    seed_lots: list[dict],
    orders_count: int,
    delivered_plants: int,
) -> bytes:
    pdf = KrishiNestPDF(footer_note="KrishiNest AI — Complete Nursery Portfolio Operational Summary")
    pdf.add_page()
    family, unicode_ok = configure_unicode_font(pdf)
    pdf.set_brand_font(family, unicode_ok)
    t = lambda v: clean_pdf_text(v, unicode_ok)
    w = pdf.w - pdf.l_margin - pdf.r_margin

    live_sheds = [s for s in sheds if not s.get("is_sample")]
    live_batches = [b for b in batches if not b.get("is_sample")]
    active_batches = [b for b in live_batches if b.get("status") == "active"]
    live_plants = sum(int(b.get("plant_count") or 0) for b in active_batches)
    total_cap = sum(int(s.get("capacity") or 0) for s in live_sheds)
    active_seeds = [s for s in seed_lots if not s.get("deleted_at")]

    draw_brand_header(
        pdf,
        family,
        unicode_ok,
        doc_title=f"Nursery Portfolio Report — {nursery_name}",
        subtitle=f"Location: {location or 'Registered Nursery'}  |  Verification: {'VERIFIED NURSERY' if verified else 'Pending Verification'}",
        badge="NURSERY PORTFOLIO",
    )

    draw_metric_cards(
        pdf,
        family,
        unicode_ok,
        [
            ("Growing Spaces", f"{len(live_sheds)} ({total_cap:,} cap)"),
            ("Active Batches", f"{len(active_batches)} live"),
            ("Available Plants", f"{live_plants:,}"),
            ("Seed Lots / Orders", f"{len(active_seeds)} / {orders_count}"),
        ],
    )

    draw_section_heading(pdf, family, unicode_ok, "Growing Spaces & Occupancy")
    shed_rows = [
        [
            str(s.get("name") or "-"),
            str(s.get("structure_type") or "shed"),
            f"{int(s.get('occupied') or 0):,} / {int(s.get('capacity') or 0):,}",
            ", ".join(s.get("sections") or []) or "-",
        ]
        for s in live_sheds[:25]
    ]
    if shed_rows:
        draw_styled_table(pdf, family, unicode_ok, ["Space Name", "Structure", "Occupied / Cap", "Sections"], shed_rows, [w * 0.28, w * 0.17, w * 0.23, w * 0.32])
    else:
        pdf.set_font(family, "", 9.0)
        pdf.multi_cell(w, 6, t("No live growing spaces recorded."), wrapmode="CHAR")

    draw_section_heading(pdf, family, unicode_ok, "Active Seedling Batches")
    batch_rows = [
        [
            f"{b.get('crop', '')} ({b.get('variety', '')})",
            str(b.get("section") or "-"),
            str(b.get("growth_stage") or "sown"),
            f"{int(b.get('plant_count') or 0):,}",
            str(b.get("sowing_date") or "-"),
        ]
        for b in active_batches[:35]
    ]
    if batch_rows:
        draw_styled_table(pdf, family, unicode_ok, ["Crop & Variety", "Section", "Stage", "Plants", "Sowing Date"], batch_rows, [w * 0.34, w * 0.18, w * 0.16, w * 0.14, w * 0.18])
    else:
        pdf.set_font(family, "", 9.0)
        pdf.multi_cell(w, 6, t("No active seedling batches recorded."), wrapmode="CHAR")

    draw_section_heading(pdf, family, unicode_ok, "Seed Inventory & Dispatch Overview")
    pdf.set_font(family, "", 9.2)
    low_seeds = [s for s in active_seeds if (s.get("low_stock_threshold") or 0) > 0 and (s.get("quantity") or 0) <= (s.get("low_stock_threshold") or 0)]
    pdf.multi_cell(
        w,
        5.8,
        t(f"Active Seed Lots: {len(active_seeds)}  |  Low-Stock Alerts: {len(low_seeds)}  |  Fulfilled/Delivered Plants: {delivered_plants:,}"),
        wrapmode="CHAR",
    )
    return bytes(pdf.output())


def build_passport_certificate_pdf(passport: dict, verification: dict) -> bytes:
    pdf = KrishiNestPDF(footer_note="KrishiNest AI — Tamper-Evident Digital Plant Passport Certificate")
    pdf.add_page()
    family, unicode_ok = configure_unicode_font(pdf)
    pdf.set_brand_font(family, unicode_ok)
    t = lambda v: clean_pdf_text(v, unicode_ok)
    w = pdf.w - pdf.l_margin - pdf.r_margin

    status = verification.get("status") or ("revoked" if passport.get("revoked") else "valid")
    banner = (
        "REVOKED PASSPORT — DO NOT RELY ON FOR NEW TRANSFERS"
        if status == "revoked"
        else "WARNING: HASH CHAIN TAMPER MISMATCH DETECTED"
        if status == "invalid"
        else None
    )

    draw_brand_header(
        pdf,
        family,
        unicode_ok,
        doc_title=f"Digital Plant Passport — {passport.get('crop', '')} {passport.get('variety', '')}".strip(),
        subtitle=f"Token: {passport.get('token', '')}  |  Issued: {str(passport.get('issued_at', ''))[:10]}",
        badge="VALID PASSPORT" if status == "valid" else status.upper(),
        banner=banner,
    )

    anch = passport.get("anchoring") or verification.get("anchoring") or {}
    draw_metric_cards(
        pdf,
        family,
        unicode_ok,
        [
            ("Chain Status", status.upper()),
            ("History Verified", f"{verification.get('history_entries_verified', 0)} records"),
            ("Grade / Stage", f"{passport.get('grade', 'A')} / {passport.get('growth_stage', '-')}"),
            ("On-Chain Anchor", "Verified" if anch.get("proof_valid") else "Pending"),
        ],
    )

    seed = passport.get("seed_lot") or {}
    draw_two_column_cards(
        pdf,
        family,
        unicode_ok,
        "Origin Nursery & Seedling Batch",
        [
            f"Nursery: {passport.get('nursery_name', '')} ({'Verified' if passport.get('nursery_verified') else 'Registered'})",
            f"Sowing Date: {passport.get('sowing_date') or 'Not recorded'}",
            f"Plant Count: {int(passport.get('plant_count') or 0):,} current / {int(passport.get('germinated_count') or 0):,} germ.",
            f"Batch ID: {passport.get('batch_id', '')}",
        ],
        "Source Seed Lot Provenance",
        [
            f"Supplier: {seed.get('supplier') or 'Not linked'}",
            f"Lot Number: {seed.get('lot_number') or 'Not linked'}",
            f"Seed Grade: {seed.get('grade') or 'ungraded'}",
            f"Tested Germ %: {seed.get('germination_rate') if seed.get('germination_rate') is not None else 'N/A'}",
        ],
    )

    draw_section_heading(pdf, family, unicode_ok, "Cryptographic Hash Chain & Blockchain Proof")
    pdf.set_font(family, "", 8.8)
    pdf.multi_cell(w, 5.2, t(f"Content Hash: {passport.get('content_hash', '')}"), wrapmode="CHAR")
    pdf.multi_cell(w, 5.2, t(f"Batch History Head Hash: {passport.get('head_history_hash', '')}"), wrapmode="CHAR")
    if anch.get("anchored"):
        pdf.multi_cell(w, 5.2, t(f"Network: {anch.get('network')}  |  Block #{anch.get('block_number')}  |  Merkle Root: {anch.get('merkle_root')}"), wrapmode="CHAR")
        pdf.multi_cell(w, 5.2, t(f"Anchor Tx Hash: {anch.get('tx_hash')}"), wrapmode="CHAR")
    pdf.ln(3)

    timeline = passport.get("timeline") or []
    if timeline:
        draw_section_heading(pdf, family, unicode_ok, "Recorded Growth & Traceability Timeline")
        rows = [
            [
                str(e.get("changed_at", ""))[:19],
                str(e.get("growth_stage") or "-"),
                f"{e.get('plant_count', 0)}",
                str(e.get("event") or ""),
            ]
            for e in timeline[:20]
        ]
        draw_styled_table(pdf, family, unicode_ok, ["Timestamp", "Stage", "Plants", "Recorded Milestone"], rows, [w * 0.24, w * 0.14, w * 0.12, w * 0.50])

    return bytes(pdf.output())


def build_fertigation_schedule_pdf(plan: dict) -> bytes:
    pdf = KrishiNestPDF(footer_note="ICAR-IIHR / SAU Deterministic Nutrient Balance — Confirm With Local Officer")
    pdf.add_page()
    family, unicode_ok = configure_unicode_font(pdf)
    pdf.set_brand_font(family, unicode_ok)
    t = lambda v: clean_pdf_text(v, unicode_ok)
    w = pdf.w - pdf.l_margin - pdf.r_margin

    draw_brand_header(
        pdf,
        family,
        unicode_ok,
        doc_title=f"Horticulture Fertigation & Nutrient Plan — {plan.get('crop', '')}",
        subtitle=f"Mode: {plan.get('mode')}  |  Stage: {plan.get('stage')}  |  Rootstock: {plan.get('rootstock', '')}",
        badge="FERTIGATION PLAN",
    )

    draw_metric_cards(
        pdf,
        family,
        unicode_ok,
        [
            ("Crop", str(plan.get("crop") or "-")),
            ("Stage", str(plan.get("stage") or "-").replace("_", " ").upper()),
            ("Budget Estimate", f"INR {plan.get('estimated_cost_inr', 0)}"),
            ("Measured pH / EC", f"{plan.get('inputs_used', {}).get('ph', '-')} / {plan.get('inputs_used', {}).get('ec_ds_m', '-')} dS/m"),
        ],
    )

    draw_section_heading(pdf, family, unicode_ok, "Calculated Input Quantities")
    qty_rows = [
        [k.replace("_", " ").title(), str(v)]
        for k, v in (plan.get("product_quantities") or {}).items()
        if k != "mode"
    ]
    if qty_rows:
        draw_styled_table(pdf, family, unicode_ok, ["Parameter / Fertilizer Product", "Calculated Quantity"], qty_rows, [w * 0.62, w * 0.38])

    draw_section_heading(pdf, family, unicode_ok, "Split Schedule & Bio-Organic Equivalents")
    for s in plan.get("split_schedule") or []:
        pdf.set_font(family, "B", 9.5)
        pdf.multi_cell(w, 5.5, t(f"Stage: {str(s.get('stage', '')).upper()}  {s.get('timing', '')}"), wrapmode="CHAR")
        pdf.set_font(family, "", 9.0)
        detail = s.get("formula") or f"Urea {s.get('urea_kg')} kg | DAP {s.get('dap_kg')} kg | MOP {s.get('mop_kg')} kg | {s.get('organic')}"
        pdf.multi_cell(w, 5.2, t(detail), wrapmode="CHAR")
        if s.get("frequency"):
            pdf.multi_cell(w, 5.0, t(f"Schedule: {s.get('frequency')}"), wrapmode="CHAR")
        pdf.ln(1.5)

    if plan.get("organic_alternatives"):
        pdf.set_font(family, "", 9.0)
        pdf.multi_cell(w, 5.5, t("Organic / Bio-Inoculants: " + " | ".join(plan["organic_alternatives"])), wrapmode="CHAR")

    pdf.ln(2)
    pdf.set_font(family, "", 8.5)
    pdf.set_text_color(100, 116, 139)
    pdf.multi_cell(w, 5.0, t(f"Citation: {plan.get('citation', '')}  —  {plan.get('disclaimer', '')}"), wrapmode="CHAR")
    return bytes(pdf.output())


def build_scheme_readiness_pdf(eval_data: dict, applications: list[dict]) -> bytes:
    pdf = KrishiNestPDF(footer_note="KrishiNest AI — Horticulture Subsidy Readiness Statement")
    pdf.add_page()
    family, unicode_ok = configure_unicode_font(pdf)
    pdf.set_brand_font(family, unicode_ok)
    t = lambda v: clean_pdf_text(v, unicode_ok)
    w = pdf.w - pdf.l_margin - pdf.r_margin

    draw_brand_header(
        pdf,
        family,
        unicode_ok,
        doc_title="Horticulture Government Scheme Readiness Statement",
        subtitle=f"State: {eval_data.get('state', '')}  |  Nursery Verification: {'Verified' if eval_data.get('nursery_verified') else 'Pending'}",
        badge="SCHEME READINESS",
    )

    draw_metric_cards(
        pdf,
        family,
        unicode_ok,
        [
            ("Nursery Capacity", f"{int(eval_data.get('total_nursery_capacity') or 0):,} plants"),
            ("Mapped Farm Land", f"{eval_data.get('total_farm_acres', 0)} acres"),
            ("Tracked Apps", str(len(applications))),
            ("Eligible Matches", str(sum(1 for s in (eval_data.get("eligible_schemes") or []) if s.get("eligible")))),
        ],
    )

    draw_section_heading(pdf, family, unicode_ok, "Official Profile Readiness Summary")
    pdf.set_font(family, "", 9.5)
    pdf.multi_cell(w, 6.0, t(eval_data.get("readiness_statement") or ""), wrapmode="CHAR")
    pdf.ln(3)

    draw_section_heading(pdf, family, unicode_ok, "Horticulture Scheme Eligibility & Document Checklist")
    rows = [
        [
            str(s.get("name") or ""),
            "ELIGIBLE SIGNAL" if s.get("eligible") else "CHECK CRITERIA",
            "; ".join(s.get("documents_needed") or []),
        ]
        for s in (eval_data.get("eligible_schemes") or [])
    ]
    if rows:
        draw_styled_table(pdf, family, unicode_ok, ["Programme", "Status", "Required Supporting Documents"], rows, [w * 0.36, w * 0.18, w * 0.46])

    if applications:
        draw_section_heading(pdf, family, unicode_ok, "Tracked Official Portal Applications")
        app_rows = [
            [
                str(a.get("scheme_name") or ""),
                str(a.get("reference_number") or ""),
                str(a.get("status") or "").upper(),
                str(a.get("deadline_date") or "-"),
            ]
            for a in applications[:20]
        ]
        draw_styled_table(pdf, family, unicode_ok, ["Scheme", "Application Ref #", "Status", "Deadline"], app_rows, [w * 0.36, w * 0.24, w * 0.18, w * 0.22])

    return bytes(pdf.output())
