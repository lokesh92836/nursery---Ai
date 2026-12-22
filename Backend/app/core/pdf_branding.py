from datetime import datetime, timezone
from pathlib import Path

from fpdf import FPDF

LOGO_PATH = Path(__file__).resolve().parent.parent / "assets" / "krishinest-logo.png"

UNICODE_FONT_CANDIDATES = [
    ("Nirmala", r"C:\Windows\Fonts\Nirmala.ttc", None),
    ("NotoSans", "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf", "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf"),
    ("DejaVu", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"),
    ("FreeSans", "/usr/share/fonts/truetype/freefont/FreeSans.ttf", "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf"),
    ("Arial", r"C:\Windows\Fonts\arial.ttf", r"C:\Windows\Fonts\arialbd.ttf"),
]


def clean_pdf_text(value, unicode_ok: bool) -> str:
    text = str(value if value is not None else "").replace("\r", " ").replace("\n", " ").strip()
    if unicode_ok:
        return text
    return text.encode("latin-1", "replace").decode("latin-1")


def configure_unicode_font(pdf: FPDF) -> tuple[str, bool]:
    for family, reg_path, bold_path in UNICODE_FONT_CANDIDATES:
        reg = Path(reg_path)
        if not reg.is_file():
            continue
        try:
            pdf.add_font(family, "", str(reg))
            bold = Path(bold_path) if bold_path and Path(bold_path).is_file() else reg
            pdf.add_font(family, "B", str(bold))
            return family, True
        except Exception:
            continue
    return "Helvetica", False


class KrishiNestPDF(FPDF):
    def __init__(self, *, footer_note: str = "KrishiNest AI — Horticulture & Plant Traceability Platform"):
        super().__init__()
        self._footer_note = footer_note
        self._footer_font = "Helvetica"
        self._footer_unicode = False
        self.set_margins(14, 14, 14)
        self.set_auto_page_break(auto=True, margin=16)
        self.alias_nb_pages()

    def set_brand_font(self, family: str, unicode_ok: bool):
        self._footer_font = family
        self._footer_unicode = unicode_ok

    def footer(self):
        self.set_y(-12)
        self.set_draw_color(203, 213, 206)
        self.set_line_width(0.25)
        w = self.w - self.l_margin - self.r_margin
        self.line(self.l_margin, self.get_y(), self.l_margin + w, self.get_y())
        self.ln(1.5)
        self.set_font(self._footer_font, "", 7.5)
        self.set_text_color(100, 116, 139)
        ts = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
        left = clean_pdf_text(f"{self._footer_note}  |  Generated {ts}", self._footer_unicode)
        right = clean_pdf_text(f"Page {self.page_no()}/{{nb}}", self._footer_unicode)
        self.cell(w * 0.78, 5, left, align="L")
        self.cell(w * 0.22, 5, right, align="R")


def draw_brand_header(
    pdf: KrishiNestPDF,
    family: str,
    unicode_ok: bool,
    *,
    doc_title: str,
    subtitle: str = "",
    badge: str = "OFFICIAL DOCUMENT",
    banner: str | None = None,
) -> None:
    t = lambda v: clean_pdf_text(v, unicode_ok)
    w = pdf.w - pdf.l_margin - pdf.r_margin
    x0 = pdf.l_margin
    y0 = pdf.get_y()

    # Executive forest green brand header bar
    bar_h = 22.0
    pdf.set_fill_color(10, 80, 48)
    pdf.rect(x0, y0, w, bar_h, style="F")

    # Logo tile on left
    if LOGO_PATH.is_file():
        pdf.set_fill_color(255, 255, 255)
        pdf.rect(x0 + 3.5, y0 + 3.0, 16.0, 16.0, style="F")
        pdf.image(str(LOGO_PATH), x=x0 + 4.2, y=y0 + 3.7, w=14.6, h=14.6)
        text_x = x0 + 23.0
    else:
        text_x = x0 + 5.0

    # Brand wordmark & tagline
    pdf.set_xy(text_x, y0 + 3.5)
    pdf.set_text_color(255, 255, 255)
    pdf.set_font(family, "B", 14.5)
    pdf.cell(w * 0.56, 7.0, t("KrishiNest AI"))

    pdf.set_xy(text_x, y0 + 11.5)
    pdf.set_text_color(198, 232, 209)
    pdf.set_font(family, "", 8.0)
    pdf.cell(w * 0.60, 5.5, t("Cloud-Mobile Precision Agriculture & Nursery Traceability"))

    # Right document pill
    pill_w = min(56.0, w * 0.30)
    pill_x = x0 + w - pill_w - 3.5
    pdf.set_fill_color(220, 238, 227)
    pdf.set_text_color(10, 80, 48)
    pdf.set_xy(pill_x, y0 + 6.5)
    pdf.set_font(family, "B", 8.0)
    pdf.cell(pill_w, 8.5, t(badge), align="C", fill=True)

    pdf.set_y(y0 + bar_h + 3.0)

    # Document Title & Subtitle bar
    pdf.set_text_color(10, 80, 48)
    pdf.set_font(family, "B", 13.5)
    pdf.multi_cell(w, 6.8, t(doc_title), wrapmode="CHAR")
    if subtitle:
        pdf.set_text_color(82, 101, 90)
        pdf.set_font(family, "", 9.0)
        pdf.multi_cell(w, 5.2, t(subtitle), wrapmode="CHAR")

    # Crisp emerald accent divider
    pdf.set_draw_color(10, 80, 48)
    pdf.set_line_width(0.45)
    y_line = pdf.get_y() + 1.5
    pdf.line(x0, y_line, x0 + w, y_line)
    pdf.set_y(y_line + 3.0)

    if banner:
        pdf.set_fill_color(255, 244, 217)
        pdf.set_draw_color(217, 119, 6)
        pdf.set_text_color(133, 96, 13)
        pdf.set_font(family, "B", 9.5)
        pdf.multi_cell(w, 7.2, t(banner), border=1, align="C", fill=True, wrapmode="CHAR")
        pdf.ln(3)


def draw_section_heading(pdf: KrishiNestPDF, family: str, unicode_ok: bool, title: str) -> None:
    t = lambda v: clean_pdf_text(v, unicode_ok)
    w = pdf.w - pdf.l_margin - pdf.r_margin
    x0 = pdf.l_margin
    y0 = pdf.get_y()
    if y0 > pdf.h - 32:
        pdf.add_page()
        y0 = pdf.get_y()
    pdf.set_fill_color(234, 245, 236)
    pdf.rect(x0, y0, w, 7.2, style="F")
    pdf.set_fill_color(10, 80, 48)
    pdf.rect(x0, y0, 1.8, 7.2, style="F")
    pdf.set_xy(x0 + 3.5, y0 + 0.4)
    pdf.set_text_color(10, 80, 48)
    pdf.set_font(family, "B", 10.0)
    pdf.cell(w - 4.0, 6.4, t(title))
    pdf.set_y(y0 + 8.5)
    pdf.set_text_color(30, 41, 59)


def draw_metric_cards(pdf: KrishiNestPDF, family: str, unicode_ok: bool, items: list[tuple[str, str]]) -> None:
    if not items:
        return
    t = lambda v: clean_pdf_text(v, unicode_ok)
    w = pdf.w - pdf.l_margin - pdf.r_margin
    gap = 3.0
    n = min(4, len(items))
    card_w = (w - gap * (n - 1)) / n
    y0 = pdf.get_y()
    if y0 > pdf.h - 34:
        pdf.add_page()
        y0 = pdf.get_y()
    card_h = 15.5
    for idx, (label, val) in enumerate(items[:4]):
        cx = pdf.l_margin + idx * (card_w + gap)
        pdf.set_fill_color(242, 248, 243)
        pdf.set_draw_color(185, 220, 194)
        pdf.set_line_width(0.25)
        pdf.rect(cx, y0, card_w, card_h, style="DF")
        pdf.set_xy(cx + 2.5, y0 + 2.2)
        pdf.set_font(family, "", 7.5)
        pdf.set_text_color(100, 116, 139)
        pdf.cell(card_w - 5.0, 4.2, t(label)[:32])
        pdf.set_xy(cx + 2.5, y0 + 7.2)
        pdf.set_font(family, "B", 10.5)
        pdf.set_text_color(10, 80, 48)
        pdf.cell(card_w - 5.0, 6.0, t(val)[:28])
    pdf.set_y(y0 + card_h + 4.0)
    pdf.set_text_color(30, 41, 59)


def draw_two_column_cards(
    pdf: KrishiNestPDF,
    family: str,
    unicode_ok: bool,
    left_title: str,
    left_lines: list[str],
    right_title: str,
    right_lines: list[str],
) -> None:
    t = lambda v: clean_pdf_text(v, unicode_ok)
    w = pdf.w - pdf.l_margin - pdf.r_margin
    gap = 4.0
    col_w = (w - gap) / 2.0
    if pdf.get_y() > pdf.h - 55:
        pdf.add_page()
    y_start = pdf.get_y()

    def _render_side(x_pos: float, title: str, lines: list[str]) -> float:
        pdf.set_xy(x_pos + 3.0, y_start + 2.5)
        pdf.set_font(family, "B", 9.5)
        pdf.set_text_color(10, 80, 48)
        pdf.multi_cell(col_w - 6.0, 5.5, t(title), wrapmode="CHAR")
        pdf.set_font(family, "", 9.0)
        pdf.set_text_color(30, 41, 59)
        for ln in lines:
            pdf.set_x(x_pos + 3.0)
            pdf.multi_cell(col_w - 6.0, 5.0, t(ln), wrapmode="CHAR")
        return pdf.get_y() + 2.5

    # Draw text into columns, then draw uniform enclosing borders afterward? Wait: rect(DF) fills!
    # So estimate height safely via dry pass or render background cleanly using minimal padding:
    pdf.set_font(family, "", 9.0)
    line_estimate = lambda lines: sum(max(1, (len(t(line)) // 38) + 1) for line in lines) * 5.0 + 11.0
    est_h = max(line_estimate(left_lines), line_estimate(right_lines), 22.0)

    # First pass text height measurement isn't even needed if we allow dynamic growth safely:
    x_left = pdf.l_margin
    x_right = pdf.l_margin + col_w + gap
    if y_start + est_h > pdf.h - 18:
        pdf.add_page()
        y_start = pdf.get_y()

    # Fill card backgrounds first, then render wrapped text, then stroke clean border matching max bottom Y
    pdf.set_fill_color(248, 251, 249)
    pdf.rect(x_left, y_start, col_w, est_h, style="F")
    pdf.rect(x_right, y_start, col_w, est_h, style="F")

    y_end_left = _render_side(x_left, left_title, left_lines)
    y_end_right = _render_side(x_right, right_title, right_lines)
    actual_h = max(est_h, y_end_left - y_start, y_end_right - y_start)

    pdf.set_draw_color(213, 229, 216)
    pdf.set_line_width(0.25)
    pdf.rect(x_left, y_start, col_w, actual_h, style="D")
    pdf.rect(x_right, y_start, col_w, actual_h, style="D")
    pdf.set_y(y_start + actual_h + 4.0)


def draw_styled_table(
    pdf: KrishiNestPDF,
    family: str,
    unicode_ok: bool,
    headers: list[str],
    rows: list[list[str]],
    col_widths: list[float],
) -> None:
    t = lambda v: clean_pdf_text(v, unicode_ok)
    if pdf.get_y() > pdf.h - 32:
        pdf.add_page()

    # Table Header
    pdf.set_fill_color(10, 80, 48)
    pdf.set_draw_color(10, 80, 48)
    pdf.set_text_color(255, 255, 255)
    pdf.set_font(family, "B", 9.0)
    for idx, head in enumerate(headers):
        pdf.cell(col_widths[idx], 7.5, t(head), border=1, fill=True)
    pdf.ln()

    # Rows with alternating subtle tint
    pdf.set_draw_color(220, 232, 223)
    pdf.set_text_color(30, 41, 59)
    pdf.set_font(family, "", 8.8)
    for r_idx, row in enumerate(rows):
        if pdf.get_y() > pdf.h - 22:
            pdf.add_page()
            pdf.set_fill_color(10, 80, 48)
            pdf.set_text_color(255, 255, 255)
            pdf.set_font(family, "B", 9.0)
            for idx, head in enumerate(headers):
                pdf.cell(col_widths[idx], 7.5, t(head), border=1, fill=True)
            pdf.ln()
            pdf.set_text_color(30, 41, 59)
            pdf.set_font(family, "", 8.8)

        if r_idx % 2 == 1:
            pdf.set_fill_color(247, 250, 247)
            fill = True
        else:
            pdf.set_fill_color(255, 255, 255)
            fill = True
        for idx, val in enumerate(row):
            safe = t(val)
            max_chars = max(10, int(col_widths[idx] * 0.62))
            if len(safe) > max_chars:
                safe = safe[: max_chars - 3] + "..."
            pdf.cell(col_widths[idx], 7.0, safe, border=1, fill=fill)
        pdf.ln()
    pdf.ln(3.0)
