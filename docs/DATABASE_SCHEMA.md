# Database schema

PostgreSQL on Supabase, defined by SQLAlchemy 2.0 models ([`backend/app/models`](../backend/app/models)) and Alembic migrations ([`backend/alembic/versions`](../backend/alembic/versions)). UUID primary keys, `timestamptz` everywhere, and every restaurant-owned row carries `restaurant_id`.

## Tables

| Table | Purpose | Notable constraints |
|---|---|---|
| `restaurants` | Tenant. Name, `slug` (menu URL), timezone, default phone region, currency, menu settings, `join_code` (QR registration link, stable even if the slug changes), `public_join_enabled`, `is_active` (inactive = public pages closed) | `slug` unique; `join_code` unique |
| `restaurant_branding` | 1:1 with restaurants: primary/secondary/accent/background/text colours, font, welcome message, logo and favicon (URL + storage path). NULL = platform default | PK `restaurant_id`; hex-colour checks; no browser access |
| `staff_profiles` | One per Supabase Auth user (`id` = `auth.users.id`) | `email` unique |
| `restaurant_staff` | Membership + role (`OWNER`, `QUEUE_MANAGER`, `WAITER`), active flag | unique (restaurant, staff) |
| `customers` | Name, phone in E.164, WhatsApp consent + timestamp of the decision | unique (restaurant, phone) |
| `queue_counters` | Daily counter for queue numbers | PK (restaurant, business_date) |
| `queue_entries` | One visit: queue number, party size, notes, status, `registration_source` (STAFF / QR_SELF), arrival (`created_at`), assigned/completed/cancelled times | unique (restaurant, business_date, sequence); **one active entry per customer** (partial unique); party size 1–50 |
| `dining_tables` | Table number, capacity, status (`AVAILABLE`/`OCCUPIED`), `current_allocation_id`, `archived_at` | unique number per restaurant among non-archived; check: allocation ⇒ OCCUPIED |
| `table_allocations` | Allocation history (never deleted) — each row is one table **occupancy session**: table, entry, status, type, `allocated_at` (start, DB clock), `ended_at`, `occupancy_duration_seconds` (set when the session ends), end reason, staff | **one ACTIVE per table**, **one ACTIVE per entry** (partial uniques); guard trigger; check: duration is set exactly when the session has ended |
| `menu_categories` | Category name, description, order, visibility | unique (restaurant, name) |
| `menu_items` | Name, description, price, image URL/path, `dietary_type` (VEG/NON_VEG), availability | price ≥ 0 |
| `whatsapp_configurations` | Per restaurant: enabled flag, template names, language, dev-fallback phone number id override | PK restaurant_id |
| `whatsapp_integrations` | Per restaurant: own WhatsApp Business connection — WABA id, phone number id, display number, verified name, **encrypted** access token, status (`CONNECTED` / `TOKEN_INVALID` / `DISCONNECTED`), last error, connected time | PK restaurant_id; phone number id unique (partial); CONNECTED ⇒ token, phone and WABA present; no browser access |
| `whatsapp_messages` | Outbox + delivery record: type, payload, status, `wa_message_id`, `sender_phone_number_id` (webhook routing), attempts, next attempt, error, sent/delivered/read/failed times | wamid unique; one MENU per entry; one TABLE_READY per allocation |
| `activity_logs` | Action, entity, actor (NULL = system), JSON details, time | index (restaurant, time) |

**Same-restaurant foreign keys:** `customers`, `queue_entries`, `menu_categories`, `dining_tables` and `table_allocations` carry a unique `(restaurant_id, id)` key, and every reference to them is a foreign key on `(restaurant_id, <ref>_id)`. The database therefore rejects any row that links two restaurants. See [Multi-tenant architecture](MULTI_TENANT_ARCHITECTURE.md).

`archived_at` on tables is configuration ("removed from the floor plan"), not a table status. It keeps allocation history intact.

## Enums

| Enum | Values |
|---|---|
| `table_status` | `AVAILABLE`, `OCCUPIED` — **only these two** |
| `queue_status` | `WAITING`, `ASSIGNED`, `COMPLETED`, `CANCELLED` |
| `allocation_status` | `ACTIVE`, `COMPLETED`, `RELEASED` |
| `allocation_type` | `AUTOMATIC`, `MANUAL_OVERRIDE` |
| `allocation_end_reason` | `TABLE_FREED`, `NO_SHOW`, `REVERTED`, `REASSIGNED` |
| `staff_role` | `OWNER`, `QUEUE_MANAGER`, `WAITER` |
| `whatsapp_message_type` | `MENU`, `TABLE_READY` |
| `whatsapp_message_status` | `PENDING`, `SENT`, `DELIVERED`, `READ`, `FAILED`, `SKIPPED` |
| `dietary_type` | `VEG`, `NON_VEG` |
| `registration_source` | `STAFF`, `QR_SELF` |

## Relationships

```
restaurants 1─* restaurant_staff *─1 staff_profiles
restaurants 1─* customers 1─* queue_entries 1─* table_allocations *─1 dining_tables
dining_tables.current_allocation_id ─▶ table_allocations   (circular FK, added after both tables)
queue_entries / table_allocations 1─* whatsapp_messages
restaurants 1─* menu_categories 1─* menu_items
restaurants 1─1 whatsapp_configurations ; restaurants 1─1 whatsapp_integrations ; restaurants 1─* activity_logs
```

## Migrations

| Revision | Contents |
|---|---|
| `0001` | All tables, enums, indexes and constraints |
| `0002` | `smartqueue_check_allocation()` trigger: capacity ≥ party size and same-restaurant references |
| `0003` | RLS on every table. **On Supabase only:** `smartqueue_staff_role()` helper, read-only policies for realtime tables, revoke of anon/authenticated privileges, Realtime publication |
| `0004` | RLS on `alembic_version` and revoke of browser-role access to it (Supabase grants new `public` tables to `anon`/`authenticated` by default) |
| `0005` | `restaurants.join_code` (backfilled from slug), `join_code_updated_at`, `public_join_enabled`; `queue_entries.registration_source` |
| `0006` | `table_allocations.occupancy_duration_seconds` (backfilled for finished sessions) + consistency check |
| `0007` | Same-restaurant foreign keys; `restaurant_branding` (logo moved from `restaurants.logo_url`); `restaurants.is_active`; pinned `search_path` on the allocation trigger function |
| `0008` | `whatsapp_integrations` (per-restaurant WhatsApp Business connection, encrypted token) and `whatsapp_messages.sender_phone_number_id` |

```bash
alembic upgrade head      # apply
alembic check             # verify models and migrations agree
alembic downgrade base    # full rollback (tested)
```
