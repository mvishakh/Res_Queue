# Multi-tenant architecture

Smart Queue is **one application serving many restaurants**: one React frontend, one FastAPI backend, one PostgreSQL database and one deployment. Nothing restaurant-specific is written in code. Each restaurant's identity, branding and settings are rows in the database, loaded at runtime.

Related: [System architecture](SYSTEM_ARCHITECTURE.md) · [Database schema](DATABASE_SCHEMA.md) · [API](API_DOCUMENTATION.md) · [Dashboard roles](DASHBOARD_ROLES.md)

## How a request finds its restaurant

| Who | How the restaurant is identified | Trusted because |
|---|---|---|
| Guest on a QR page | `/join/<join_code>` in the URL → `GET /api/public/join/{join_code}` | The code is unique per restaurant; the page can only read public data and register into that restaurant |
| Guest on the menu | `/menu/<slug>` → `GET /api/public/menu/{slug}` | Public, read-only data |
| Staff | Supabase JWT → `restaurant_staff` membership (active) | Verified on the server for every request. `X-Restaurant-Id` only *chooses between* the user's own memberships; a restaurant the user doesn't belong to returns 403 |

The join code starts equal to the slug and then stays fixed, so printed QR codes keep working when the restaurant is renamed or rebranded. It changes only when the owner clicks **Generate new link**.

## Branding (per restaurant, from the database)

`restaurant_branding` holds primary, secondary, accent, background and text colours, font, welcome message, logo and favicon. Empty fields fall back to the platform defaults (the standard purple theme), so a new restaurant works immediately.

```
Owner → Settings → Branding ──PUT /api/branding──▶ restaurant_branding (PostgreSQL)
                         └─POST /api/branding/logo|favicon──▶ Supabase Storage <restaurant_id>/branding/…

Guest page / dashboard ──GET (public join | public menu | /api/branding)──▶ theme (defaults filled in)
        └─ src/lib/theme.ts sets CSS variables on <html>, loads the font, swaps favicon and title
```

- **Server-side resolution:** [`branding_service.resolve`](../backend/app/services/branding_service.py) merges saved values with defaults and computes `on_primary_color`, either white or dark, whichever is readable on the primary colour.
- **Validation:**
  - Hex colours only.
  - Fonts from an allow-list of Google Fonts.
  - Text-on-background contrast of at least 4.5:1 (WCAG AA).
  - Uploads checked by their real file bytes (PNG, JPEG or WebP; ICO for favicons). SVG is not accepted, because the files are served publicly.
- **Frontend theming:**
  - [`index.css`](../frontend/src/index.css) holds only platform defaults.
  - [`theme.ts`](../frontend/src/lib/theme.ts) overrides `--color-brand-*` (derived from the primary colour), `--color-canvas`, `--color-ink`, `--color-accent`, `--color-secondary`, `--color-on-brand` and `--font-sans` at runtime.
  - Only values that differ from the defaults are overridden, so an unbranded restaurant looks exactly like the standard theme.
  - The theme is removed when the page unmounts, so it never carries over to another restaurant.
- **Where it applies:** only the public guest pages: QR registration and confirmation, and the digital menu (logo, colours, font, favicon, tab title, welcome message).
- **Where it never applies:** the Queue Manager Dashboard, the Waiter Dashboard and the login page always use the fixed Smart Queue palette (see [Staff colour system](#staff-colour-system)). In the dashboards the restaurant contributes only its name and logo.

## Staff colour system

Every tenant's staff dashboards look identical: one product identity, defined once in [`index.css`](../frontend/src/index.css) and consumed through shared components in [`ui.tsx`](../frontend/src/components/ui.tsx). Pages never use raw colour values.

| Token | Value | Used for |
|---|---|---|
| Deep Plum (`plum`, `ink`, `sidebar`) | `#29243B` | Sidebar, primary text, "Customers waiting" card, queue-number tickets, selected filters |
| Coral (`coral`, `brand-700`) | `#E76F51` | Primary actions, active navigation accent, section-heading icons, highlighted chart bar |
| Saffron (`saffron`, `warn`) | `#E9A23B` | Waiting / pending status, occupancy timer, "Seated today" card |
| Teal (`teal`, `ok`) | `#278C79` | Available tables, completed / delivered status, success actions, "Available tables" card |
| Warm Ivory (`ivory`, `canvas`) | `#F5F0E7` | Main background, "Registered today" card |
| White (`surface`) | `#FFFFFF` | Cards, inputs, dialogs |
| Secondary text (`ink-muted`) | `#777183` | Descriptions, labels, table headers |
| Border (`line`) | `#E5DED4` | Borders and dividers |
| Error (`bad`) | `#D9534F` | Occupied tables, failed notifications, destructive actions |

**Readability rules:** white text on coral is only 3.1:1, so coral surfaces carry deep plum text (4.8:1). Success buttons and the teal card use a deeper teal (`ok-hover`, `#1F7566`) so white text stays above 4.5:1. Small coral or red text uses the darker shades (`brand-900`, `bad-ink`). Each status colour also has a soft fill, a text shade and a border tint of the same hue (`ok-soft`, `ok-ink`, `ok-line`, …).

**Signature elements:** queue numbers are plum "tickets" with a coral stub (`.queue-chip`), table numbers are outlined chips (`.table-chip`), page titles carry a short coral rule, and the Smart Queue logo (`ProductMark`) is the product brand in the navigation. The restaurant appears there only as the workspace name. `routing.test.tsx` checks that a restaurant with custom branding leaves both dashboards' colours and font unchanged.

Unbranded guest pages use the same palette: the server's branding defaults (`branding_service.DEFAULTS`) match these values.

## Tenant isolation, in layers

1. **API:** every staff route resolves `StaffContext` from the verified membership, and every query filters by `ctx.restaurant_id`. Roles are enforced with `require_roles(...)`.
2. **Database constraints:**
   - Every cross-table reference is a **same-restaurant foreign key** on `(restaurant_id, id)`. The database refuses, for example, a queue entry that points at another restaurant's customer, or a menu item in another restaurant's category.
   - Covered links: queue entries → customers, menu items → categories, allocations → tables and queue entries, WhatsApp messages → customers, queue entries and allocations.
   - The allocation trigger also checks capacity and same-restaurant references.
3. **Row Level Security:**
   - RLS is on for every table.
   - Browser roles get read-only access to just the realtime tables, scoped by `smartqueue_staff_role(restaurant_id)`. Waiters can't read queue or customer rows.
   - `restaurant_branding` has no browser access; it is read through the API.
4. **Storage:** uploads go to `<restaurant_id>/…` paths, written only by the backend with the service key.

## Inactive restaurants

`restaurants.is_active = false` closes a restaurant's public pages: QR registration and the menu return `403 restaurant_inactive`, and the pages say "not available". Its data and staff access are kept. Only the platform operator changes this:

```bash
python -m app.scripts.restaurant_status --list
python -m app.scripts.restaurant_status <slug> --inactive   # or --active
```

## Onboarding a restaurant (no code, no deployment)

```bash
cd backend
python -m app.scripts.bootstrap --restaurant "Harbour Grill" --slug harbour-grill \
    --owner-email owner@example.com --owner-name "Owner Name" --tables "T1:2,T2:4,T3:6"
```

This creates the restaurant row (with its QR join code), the owner's Supabase login and membership, the tables and the WhatsApp configuration row. The owner then signs in and sets up the rest:
- **Settings → Branding:** logo, colours, font, welcome message.
- **Settings → Staff & roles:** staff accounts.
- **Menu Management:** the menu.
- **QR Code:** the printable QR code.

The allocation algorithm, APIs, components and deployment are shared and unchanged.

## Validation

[`backend/tests/test_multi_tenant.py`](../backend/tests/test_multi_tenant.py) and [`frontend/src/test/branding.test.tsx`](../frontend/src/test/branding.test.tsx) check:

- **Defaults and per-restaurant branding:** a new restaurant gets the defaults, and branding one restaurant doesn't affect another.
- **Branding permissions:** only owners can change branding, staff can't reach another restaurant's branding, and uploads are stored per restaurant and type-checked.
- **Registration and isolation:** guests register at the restaurant whose QR code they scanned, and the database rejects cross-restaurant references.
- **Inactive restaurants:** public pages close.
- **Onboarding:** a new restaurant works end to end with database records only.
- **Frontend theming:** the theme is applied and removed, and switching restaurants never leaks the previous branding.

`test_allocation_*`, `test_api_security`, `test_qr`, `test_whatsapp` and `test_occupancy` show allocation, notifications and access control are unchanged.
