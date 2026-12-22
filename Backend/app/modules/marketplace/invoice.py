from datetime import datetime, timezone

from fpdf import FPDF

from app.core.pdf_branding import (
    KrishiNestPDF,
    clean_pdf_text,
    configure_unicode_font,
    draw_brand_header,
    draw_section_heading,
    draw_styled_table,
    draw_two_column_cards,
)


def generate_invoice_number(order_id: str, timestamp: str = "") -> str:
    year = timestamp[:4] if len(timestamp) >= 4 and timestamp[:4].isdigit() else str(datetime.now(timezone.utc).year)
    numeric = int(order_id[:8], 16) % 1000000
    return f"KN-{year}-{numeric:06d}"


def _clean_text(value, unicode_ok: bool) -> str:
    return clean_pdf_text(value, unicode_ok)


def _configure_font(pdf: FPDF) -> tuple[str, bool]:
    return configure_unicode_font(pdf)


def _nursery_address(details: dict) -> str:
    parts = [
        details.get("address_line"),
        details.get("village_town"),
        details.get("mandal_taluk"),
        details.get("district"),
        details.get("state"),
        details.get("pin_code"),
    ]
    return ", ".join(p.strip() for p in parts if isinstance(p, str) and p.strip())


def build_order_invoice_pdf(
    *,
    order_id: str,
    order: dict,
    nursery_profile: dict | None,
    invoice_number: str,
    demo_mode: bool,
) -> bytes:
    footer_note = (
        "DEMO PAYMENT - NOT A TAX INVOICE. Simulated payment for testing only."
        if demo_mode
        else "Generated electronically by KrishiNest AI. Confirm nursery delivery charges if applicable."
    )
    pdf = KrishiNestPDF(footer_note=footer_note)
    pdf.add_page()
    font_family, unicode_ok = _configure_font(pdf)
    pdf.set_brand_font(font_family, unicode_ok)

    t = lambda val: _clean_text(val, unicode_ok)
    w = pdf.w - pdf.l_margin - pdf.r_margin
    details = (nursery_profile or {}).get("nursery_details") or {}
    nursery_name = details.get("nursery_name") or order.get("nursery_name") or "Registered Nursery"
    nursery_addr = _nursery_address(details) or "Address not recorded"
    nursery_phone = details.get("phone_number") or order.get("nursery_contact") or "Not recorded"
    nursery_reg = details.get("registration_number") or "Not recorded"

    invoice_date = (
        (order.get("fulfilment_timestamps") or {}).get("confirmed")
        or order.get("created_at")
        or datetime.now(timezone.utc).isoformat()
    )[:10]

    subtitle = (
        f"Request ID (ReqId): {order['req_id']}  |  Invoice No: {invoice_number}  |  Date: {invoice_date}"
        if order.get("req_id")
        else f"Invoice Number: {invoice_number}  |  Invoice Date: {invoice_date}  |  Order ID: {order_id}"
    )

    draw_brand_header(
        pdf,
        font_family,
        unicode_ok,
        doc_title="Seedling Request Receipt & Invoice",
        subtitle=subtitle,
        badge="DEMO RECEIPT" if demo_mode else "OFFICIAL INVOICE",
        banner="DEMO PAYMENT - NOT A TAX INVOICE (NO REAL MONEY CHARGED)" if demo_mode else None,
    )

    fulfilment = str(order.get("fulfilment") or "pickup")
    farmer_addr = order.get("address") or ("Nursery Pickup" if fulfilment == "pickup" else "Not provided")

    draw_two_column_cards(
        pdf,
        font_family,
        unicode_ok,
        "Seller / Nursery Details",
        [
            f"Nursery Name: {nursery_name}",
            f"Registration No: {nursery_reg}",
            f"Phone / Contact: {nursery_phone}",
            f"Address: {nursery_addr}",
        ],
        "Buyer / Farmer Details",
        [
            f"Farmer Name: {order.get('farmer_name') or 'Farmer'}",
            f"Phone: {order.get('phone') or 'Not recorded'}",
            f"Fulfilment: {'Delivery' if fulfilment == 'delivery' else 'Nursery Pickup'}  ({(order.get('status') or 'confirmed').upper()})",
            f"Delivery / Address: {farmer_addr}",
        ],
    )

    draw_section_heading(pdf, font_family, unicode_ok, "Order Item Summary")

    qty_text = f"{order.get('quantity', 0)} {order.get('unit', 'plant')}"
    unit_price = float(order.get("unit_price") or 0)
    subtotal = float(order.get("subtotal") or 0)

    draw_styled_table(
        pdf,
        font_family,
        unicode_ok,
        ["Crop", "Variety", "Qty / Unit", "Unit Price", "Line Total"],
        [
            [
                str(order.get("crop") or "-"),
                str(order.get("variety") or "-"),
                f"{qty_text} ({order.get('plants', 0)} pl)",
                f"INR {unit_price:.2f}",
                f"INR {subtotal:.2f}",
            ]
        ],
        [w * 0.27, w * 0.24, w * 0.16, w * 0.16, w * 0.17],
    )

    # Highlighted Subtotal Box
    pdf.set_fill_color(242, 248, 243)
    pdf.set_draw_color(185, 220, 194)
    pdf.set_font(font_family, "B", 11)
    pdf.set_text_color(10, 80, 48)
    pdf.cell(w, 8.5, t(f"Seedling Subtotal: INR {subtotal:.2f}"), border=1, align="R", fill=True)
    pdf.ln(11)

    p_status = str(order.get("payment_status") or "unpaid").lower()
    p_display = {
        "unpaid": "UNPAID",
        "pay_at_nursery": "PAY AT NURSERY (PENDING)",
        "pending_cod": "UNPAID (PAY ON PICKUP/DELIVERY)",
        "processing": "PROCESSING",
        "paid": "PAID",
        "failed": "FAILED",
        "refunded": "REFUNDED",
    }.get(p_status, p_status.upper())

    draw_section_heading(pdf, font_family, unicode_ok, "Payment & Settlement Summary")
    pdf.set_font(font_family, "", 9.5)
    pdf.set_text_color(30, 41, 59)
    pdf.multi_cell(w, 5.8, t(f"Payment Status: {p_display}"), wrapmode="CHAR")
    if order.get("payment_method"):
        method_disp = "PAY AT NURSERY" if order.get("payment_method") == "pay_at_nursery" else str(order.get("payment_method")).upper()
        pdf.multi_cell(w, 5.8, t(f"Payment Method: {method_disp}"), wrapmode="CHAR")
    ref_id = order.get("payment_reference") or order.get("razorpay_payment_id")
    if ref_id:
        pdf.multi_cell(w, 5.8, t(f"Payment Reference: {ref_id}"), wrapmode="CHAR")
    if order.get("paid_at"):
        pdf.multi_cell(w, 5.8, t(f"Paid At: {order.get('paid_at')}"), wrapmode="CHAR")
    if order.get("amount_paid") is not None:
        pdf.multi_cell(w, 5.8, t(f"Amount Paid: INR {float(order.get('amount_paid')):.2f}"), wrapmode="CHAR")
    if order.get("refund_reference") or p_status == "refunded":
        pdf.set_text_color(180, 35, 24)
        pdf.multi_cell(w, 5.8, t(f"Refund Status: REFUNDED  |  Refund Ref: {order.get('refund_reference') or 'Recorded'}"), wrapmode="CHAR")
        if order.get("refunded_at"):
            pdf.multi_cell(w, 5.8, t(f"Refunded At: {order.get('refunded_at')}"), wrapmode="CHAR")
        if order.get("refund_reason"):
            pdf.multi_cell(w, 5.8, t(f"Refund Reason: {order.get('refund_reason')}"), wrapmode="CHAR")
        pdf.set_text_color(30, 41, 59)

    pdf.ln(3)
    pdf.set_font(font_family, "", 8.5)
    pdf.set_text_color(100, 116, 139)
    pdf.multi_cell(w, 5.0, t(footer_note), wrapmode="CHAR")

    return bytes(pdf.output())
