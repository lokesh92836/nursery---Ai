"""Migrate legacy nursery-owner roles; run from Backend as a module."""
import argparse

from firebase_admin import auth
from google.cloud.firestore_v1.base_query import FieldFilter

from app.core.firebase import ensure_database_writes_enabled, get_firebase_app, get_firestore_client
from app.core.roles import ROLE_DEFINITIONS


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-id", required=True, help="Expected Firebase project ID")
    parser.add_argument("--apply", action="store_true", help="Apply updates; default is a read-only dry run")
    args = parser.parse_args()
    app = get_firebase_app()
    if app.project_id != args.project_id:
        parser.error("Firebase project does not match --project-id")
    if args.apply:
        ensure_database_writes_enabled()
    db = get_firestore_client()
    users = db.collection("users").where(filter=FieldFilter("role", "==", "nursery_owner")).stream()
    profiles = 0
    for user in users:
        profiles += 1
        if args.apply:
            user.reference.update({"role": "nursery"}, option=db.write_option(last_update_time=user.update_time))
    claims = 0
    for user in auth.list_users(app=app).iterate_all():
        custom = user.custom_claims or {}
        if custom.get("role") == "nursery_owner":
            claims += 1
            if args.apply:
                auth.set_custom_user_claims(user.uid, {**custom, "role": "nursery"}, app=app)
    role_ref = db.collection("roles").document("nursery")
    if args.apply and not role_ref.get().exists:
        role_ref.create({"role_id": "nursery", **ROLE_DEFINITIONS["nursery"]})
    print(f"{'Updated' if args.apply else 'Would update'} {profiles} profiles and {claims} Firebase claims.")
    print("The nursery role definition is created if missing; existing tokens remain valid.")


if __name__ == "__main__":
    main()
