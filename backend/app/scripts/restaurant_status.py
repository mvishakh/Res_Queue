"""Platform operator tool: activate or deactivate a restaurant.

An inactive restaurant keeps all its data and its staff can still sign in, but its public
pages (QR registration and digital menu) show "not available".

    python -m app.scripts.restaurant_status <slug> --inactive
    python -m app.scripts.restaurant_status <slug> --active
    python -m app.scripts.restaurant_status --list
"""

import argparse

from sqlalchemy import select

from app.core.database import SessionLocal
from app.models import Restaurant
from app.services.common import log_activity


def main() -> None:
    p = argparse.ArgumentParser(description="Activate or deactivate a restaurant")
    p.add_argument("slug", nargs="?", help="Restaurant slug (menu link name)")
    state = p.add_mutually_exclusive_group()
    state.add_argument("--active", action="store_true")
    state.add_argument("--inactive", action="store_true")
    p.add_argument("--list", action="store_true", help="List all restaurants and their status")
    args = p.parse_args()

    with SessionLocal() as db:
        if args.list:
            for r in db.scalars(select(Restaurant).order_by(Restaurant.name)):
                print(f"{'active  ' if r.is_active else 'INACTIVE'}  {r.slug:<30} {r.name}")
            return
        if not args.slug or not (args.active or args.inactive):
            p.error("give a slug and --active or --inactive (or use --list)")
        r = db.scalar(select(Restaurant).where(Restaurant.slug == args.slug))
        if r is None:
            raise SystemExit(f"No restaurant with slug '{args.slug}'")
        r.is_active = bool(args.active)
        log_activity(db, restaurant_id=r.id, action="RESTAURANT_ACTIVATED" if r.is_active else "RESTAURANT_DEACTIVATED",
                     entity_type="restaurant", entity_id=r.id, actor_id=None, details={"by": "platform operator"})
        db.commit()
        print(f"{r.name} is now {'active' if r.is_active else 'inactive'}")


if __name__ == "__main__":
    main()
