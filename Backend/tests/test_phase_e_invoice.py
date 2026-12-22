import re
import zlib

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.security import Principal, get_current_user
from app.main import create_app
from app.modules.marketplace import invoice as invoice_module
from app.modules.marketplace import payments as payments_module


class Snap:
    def __init__(self, data, doc_id=None):
        self._data = dict(data) if data is not None else None
        self.exists = data is not None
        self.id = doc_id

    def to_dict(self):
        return dict(self._data) if self._data is not None else None


class DocRef:
    def __init__(self, db, path):
        self.db = db
        self.path = path
        self.id = path.rsplit("/", 1)[-1]

    def get(self):
        return Snap(self.db.records.get(self.path), self.id)

    def update(self, data):
        self.db.records[self.path].update(data)


class ColRef:
    def __init__(self, db, path):
        self.db = db
        self.path = path

    def document(self, doc_id):
        return DocRef(self.db, f"{self.path}/{doc_id}")


class FakeDB:
    def __init__(self):
        self.records = {}

    def collection(self, name):
        return ColRef(self, name)


def _extract_ascii_pdf_streams(pdf_bytes: bytes) -> str:
    chunks = []
    for raw in re.findall(rb"stream\r?\n(.*?)\r?\nendstream", pdf_bytes, flags=re.S):
        try:
            chunks.append(zlib.decompress(raw).decode("latin-1", "ignore"))
        except Exception:
            chunks.append(raw.decode("latin-1", "ignore"))
    return "\n".join(chunks)


def _make_order(**overrides):
    base = {
        "farmer_uid": "farmer-1",
        "owner_uid": "owner-1",
        "farmer_name": "Kisan Patel",
        "phone": "9876543210",
        "nursery_name": "Green Valley Nursery",
        "nursery_contact": "9988776655",
        "crop": "Tomato",
        "variety": "Arka Vikas",
        "quantity": 4,
        "unit": "tray",
        "plants": 400,
        "unit_price": 250.0,
        "subtotal": 1000.0,
        "fulfilment": "delivery",
        "address": "Plot 12, Medchal Road, Telangana",
        "status": "confirmed",
        "payment_status": "unpaid",
        "fulfilment_timestamps": {"requested": "2026-12-17T08:00:00+00:00", "confirmed": "2026-12-17T09:00:00+00:00"},
        "created_at": "2026-12-17T08:00:00+00:00",
    }
    base.update(overrides)
    return base


def _setup_client(monkeypatch, db: FakeDB, role: str, uid: str, payment_mode: str = "demo"):
    app = create_app()
    app.dependency_overrides[get_current_user] = lambda: Principal(uid=uid, role=role)
    monkeypatch.setattr(payments_module, "get_firestore_client", lambda: db)
    monkeypatch.setattr(
        payments_module,
        "get_settings",
        lambda: Settings(
            app_env="development",
            payment_mode=payment_mode,
            demo_payments_enabled=(payment_mode == "demo"),
            razorpay_key_id="rzp_test_123" if payment_mode == "razorpay" else "",
            razorpay_key_secret="secret_123" if payment_mode == "razorpay" else "",
        ),
    )
    return TestClient(app)


def test_invoice_auth_and_status_gating(monkeypatch):
    db = FakeDB()
    order_id = "1" * 32
    db.records["users/owner-1"] = {
        "nursery_details": {
            "nursery_name": "SunGrow Seedlings",
            "registration_number": "TS-NUR-8842",
            "phone_number": "9000112233",
            "address_line": "NH 44",
            "district": "Siddipet",
            "state": "Telangana",
            "pin_code": "502103",
        }
    }
    db.records[f"marketplace_orders/{order_id}"] = _make_order(status="requested", fulfilment_timestamps={})

    farmer_client = _setup_client(monkeypatch, db, "farmer", "farmer-1")
    blocked = farmer_client.get(f"/api/v1/marketplace/orders/{order_id}/invoice")
    assert blocked.status_code == 409
    assert blocked.json()["error"]["code"] == "invoice_unavailable"

    admin_client = _setup_client(monkeypatch, db, "super_admin", "admin-1")
    assert admin_client.get(f"/api/v1/marketplace/orders/{order_id}/invoice").status_code == 403

    stranger_client = _setup_client(monkeypatch, db, "farmer", "farmer-2")
    db.records[f"marketplace_orders/{order_id}"]["status"] = "confirmed"
    assert stranger_client.get(f"/api/v1/marketplace/orders/{order_id}/invoice").status_code == 404


def test_invoice_download_farmer_and_nursery_and_filename(monkeypatch):
    db = FakeDB()
    order_id = "ab" * 16
    db.records["users/owner-1"] = {
        "nursery_details": {
            "nursery_name": "Deccan Polyhouse",
            "registration_number": "AP-REG-109",
            "phone_number": "9440011223",
            "village_town": "Guntur",
            "state": "Andhra Pradesh",
        }
    }
    db.records[f"marketplace_orders/{order_id}"] = _make_order(
        status="delivered",
        payment_status="paid",
        payment_method="upi",
        payment_reference="DEMO-20261217-ABCDEF",
        paid_at="2026-12-17T10:15:00+00:00",
        amount_paid=1000.0,
    )

    farmer_client = _setup_client(monkeypatch, db, "farmer", "farmer-1")
    res_farmer = farmer_client.get(f"/api/v1/marketplace/orders/{order_id}/invoice")
    assert res_farmer.status_code == 200
    assert res_farmer.headers["content-type"] == "application/pdf"
    assert res_farmer.content.startswith(b"%PDF-")

    expected_inv = invoice_module.generate_invoice_number(order_id, "2026-12-17T08:00:00+00:00")
    assert f'filename="invoice-{expected_inv}.pdf"' in res_farmer.headers["content-disposition"]
    assert db.records[f"marketplace_orders/{order_id}"]["invoice_number"] == expected_inv

    nursery_client = _setup_client(monkeypatch, db, "nursery", "owner-1")
    res_nursery = nursery_client.get(f"/api/v1/marketplace/orders/{order_id}/invoice")
    assert res_nursery.status_code == 200
    assert res_nursery.content.startswith(b"%PDF-")


def test_invoice_pdf_contents_unicode_and_demo_vs_live_banner(monkeypatch):
    # First inspect ASCII stream text using Helvetica fallback so every label can be asserted verbatim
    monkeypatch.setattr(invoice_module, "_configure_font", lambda _pdf: ("Helvetica", False))
    unpaid_pdf = invoice_module.build_order_invoice_pdf(
        order_id="cd" * 16,
        order=_make_order(payment_status="unpaid"),
        nursery_profile={"nursery_details": {"nursery_name": "Haritha Nursery", "registration_number": "KA-22"}},
        invoice_number="KN-2026-000123",
        demo_mode=True,
    )
    unpaid_text = _extract_ascii_pdf_streams(unpaid_pdf)
    for token in [
        "DEMO PAYMENT - NOT A TAX INVOICE",
        "KN-2026-000123",
        "Haritha Nursery",
        "KA-22",
        "Kisan Patel",
        "Tomato",
        "Arka Vikas",
        "INR 1000.00",
        "UNPAID",
    ]:
        assert token in unpaid_text

    refunded_live_pdf = invoice_module.build_order_invoice_pdf(
        order_id="ef" * 16,
        order=_make_order(
            status="cancelled",
            payment_status="refunded",
            payment_method="card",
            payment_reference="DEMO-20261217-999999",
            paid_at="2026-12-17T09:30:00+00:00",
            amount_paid=1000.0,
            refund_reference="RFND-EFEFEFEF",
            refunded_at="2026-12-17T10:00:00+00:00",
            refund_reason="Cancelled after payment",
        ),
        nursery_profile={},
        invoice_number="KN-2026-000999",
        demo_mode=False,
    )
    refunded_text = _extract_ascii_pdf_streams(refunded_live_pdf)
    assert "DEMO PAYMENT - NOT A TAX INVOICE" not in refunded_text
    assert "REFUNDED" in refunded_text
    assert "RFND-EFEFEFEF" in refunded_text
    assert "Cancelled after payment" in refunded_text

    # Unmocked Unicode + very long unbroken name rendering must succeed cleanly on any OS
    monkeypatch.undo()
    unicode_pdf = invoice_module.build_order_invoice_pdf(
        order_id="fe" * 16,
        order=_make_order(
            farmer_name="రాజేష్ कुमार " + ("X" * 140),
            crop="టమాటా टमाटर",
            variety="సుదీర్ఘ-వెరైటీ-" + ("V" * 80),
            address="హైదరాబాద్, तेलंगाना, India " + ("Lane9/" * 25),
            payment_status="paid",
            payment_method="upi",
            payment_reference="DEMO-20261217-123456",
            amount_paid=1000.0,
        ),
        nursery_profile={"nursery_details": {"nursery_name": "సూర్య నర్సరీ सूर्या नर्सरी " + ("N" * 80)}},
        invoice_number="KN-2026-004242",
        demo_mode=True,
    )
    assert unicode_pdf.startswith(b"%PDF-")
    assert len(unicode_pdf) > 800
