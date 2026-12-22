from app.core.roles import normalize_role


def test_legacy_nursery_role_normalizes_without_changing_other_roles():
    assert normalize_role("nursery_owner") == "nursery"
    assert normalize_role("nursery") == "nursery"
    assert normalize_role("farmer") == "farmer"
