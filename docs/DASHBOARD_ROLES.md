# Dashboards and roles

One React application, **exactly two staff dashboards**, and no customer dashboard.

| Route | Who | Layout |
|---|---|---|
| `/login` | all staff | shared login |
| `/` | signed-in staff | redirects by role |
| `/manager/*` | Owner, Queue Manager | **Dashboard 1 — Queue Manager** |
| `/waiter/*` | Waiter | **Dashboard 2 — Waiter** |
| `/menu/:slug` | anyone | public digital menu (not a dashboard) |
| `/join/:code` | anyone | public QR self-registration: one form, then the queue number (not a dashboard; no login or tracking) |

Both dashboards use one fixed Smart Queue colour palette for every restaurant; restaurant branding (colours, font) applies only to the public guest pages. In the dashboards the restaurant contributes its name and logo (see [Multi-tenant architecture](MULTI_TENANT_ARCHITECTURE.md#staff-colour-system)).

Route guards ([`frontend/src/auth/guards.tsx`](../frontend/src/auth/guards.tsx)) redirect anyone who opens the wrong dashboard to their own. The backend independently rejects any request the role is not allowed to make (403), so hiding a button is never the only protection.

## Dashboard 1 — Queue Manager

| Page | Contents | Owner only? |
|---|---|---|
| Dashboard | Waiting count, available/total tables, seated today, registered today, recent registrations/allocations/WhatsApp activity, **failed-message alert with retry** | |
| Customer Registration | Name, WhatsApp number, guests (stepper + quick picks), notes, explicit consent; shows the queue number, table (if seated immediately) and menu-message status; resolves duplicates | |
| Waiting List | FCFS order with position, queue no., name, phone, guests, arrival, live waiting time, status, WhatsApp status; filters, search, cancel with confirmation | |
| Tables Overview | Live table grid (read-only), undo control for corrections | |
| Customers | Search, visit counts, history per customer | |
| Menu Management | Categories, items, prices, descriptions, veg/non-veg, photos, availability, public link | |
| QR Code | The restaurant's auto-generated QR code: preview, download PNG/SVG, print a poster, copy link, preview the join page; owner can switch self-registration on/off and generate a new link | partly |
| Allocation History | All allocations; **No-show release** and **Move** overrides (confirmed, logged) | |
| Analytics | Registered, served, average wait, cancellations/no-shows, daily and hourly charts, table usage | |
| Settings | Restaurant info, **branding** for the guest pages (colours, font, logo, favicon, welcome message with live preview), tables, staff & roles, WhatsApp configuration, activity log | ✔ |

The Queue Manager never picks customers for tables. Allocation is automatic, and overrides exist only for exceptions.

## Dashboard 2 — Waiter

| Page | Contents |
|---|---|
| Table Overview | Card grid: table number, seats, the party seated (queue no., name, guests, since), a live **occupancy timer** (HH:MM:SS) on occupied tables, green **Available** badge, large **Mark as Available** button |
| Table Availability | Compact list of tables with guests, each with **Mark as Available** |
| Allocation Updates | Live feed of allocations |
| Profile | Name, role, restaurant, sign out |

There is no registration, waiting list, reordering, menu, analytics, billing or messaging settings. Waiters never see customer phone numbers; Realtime/RLS doesn't send them queue or customer rows either. A mis-tap can be undone from the card for 15 minutes.

*Wireframe note:* occupied cards show the seated party instead of a prominent "Occupied" label. The data model still uses `OCCUPIED`.

## Permission matrix (enforced in FastAPI)

| Capability | Owner | Queue Manager | Waiter |
|---|:-:|:-:|:-:|
| Register / list / cancel queue entries | ✔ | ✔ | |
| View tables and allocations | ✔ | ✔ | ✔ |
| Mark table available | ✔ | | ✔ |
| Undo mark-available (nobody reseated yet) | ✔ | ✔ | ✔ |
| Undo after reallocation, no-show release, move | ✔ | ✔ | |
| Customers, analytics, dashboard, notifications, activity | ✔ | ✔ | |
| Menu management | ✔ | ✔ | |
| QR code: view, download, print, copy link | ✔ | ✔ | |
| QR code: generate new link, self-registration on/off | ✔ | | |
| Tables configuration, restaurant settings, branding, staff, WhatsApp config | ✔ | | |

Queue Managers can't mark tables available because routine table updates belong to the Waiter Dashboard. Owners can, as administrators.
