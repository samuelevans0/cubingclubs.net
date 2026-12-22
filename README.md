# CubingClubs.net

[CubingClubs.net](https://cubingclubs.net) helps people find local speedcubing
clubs. Visitors can browse a map or directory, see meeting details and contact
a club. Club owners can create an account and manage their listing.

This repository contains the website, its API and the Worker that sends
submission reminders.

## Features

- Map and directory of approved clubs, with server-rendered pages, location
  pages and a generated sitemap.
- Club pages with meetings, address, contact and social links, logos and photos.
- Club owner accounts: sign up, verify email, save drafts, submit a club, manage
  meetings and get optional web push when a club is approved or denied.
- Admin panel to approve or deny clubs, create users, edit meetings, update the
  privacy policy and enable browser push notifications.
- Daily reminder Worker for unfinished sign-ups, with one-click unsubscribe.
- Installable PWA with an offline notice, self-hosted fonts and Leaflet.

## How it works

- Cloudflare Pages: static pages in `public/`, Pages Functions in `functions/`.
- Cloudflare D1 (binding `DB`) for clubs, users, meetings and settings.
- A separate Cloudflare Worker in `cubingclubs-reminders/` for the daily
  reminder cron.
- Plain HTML, CSS and JavaScript on the client, with no build step.
- Node 22.13 or newer for the tests (`node:test` and `node:sqlite`).

## Local development

```sh
cp .dev.vars.example .dev.vars
npx wrangler@4 d1 execute globalcubing --local --file=schema.sql
npx wrangler@4 pages dev --port 8788
```

The local Turnstile test keys let you use forms on localhost.
Email sends fail until `RESEND_API_KEY` and `EMAIL_FROM` are filled in. The local
database lives under `.wrangler/` (gitignored).

## Run the tests

```sh
node scripts/verify-ssr.mjs && node --test tests/*.test.mjs
```

The tests run the real Functions against an in-memory SQLite copy of the schema
(`tests/schema.sql`) with stubbed Turnstile and Resend calls. They need no
Cloudflare account.

## API overview

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/api/clubs` | None | Approved, visible clubs for the map |
| GET | `/api/status` | None | Reminder heartbeat and last send result |
| POST | `/api/auth/login` | Captcha | Sign in |
| POST | `/api/auth/logout` | Session | Sign out |
| GET | `/api/auth/me` | Session | Current user and club |
| POST | `/api/club/autosave`, `/api/club/update` | Session | Save or submit a club |
| GET, POST, PUT, DELETE | `/api/club/meetings` | Session | The owner's meetings |
| POST | `/api/admin/create-user` | Admin session | Create an account |
| POST | `/api/admin/approve` | Admin session | Approve or deny a club |

This is a selection of endpoints. See the handlers under `functions/api/` for
request and response details.

## License

This project is licensed under the [MIT License](LICENSE).

Bundled fonts and Leaflet are covered by their own licenses in
[public/fonts](public/fonts) and [public/leaflet](public/leaflet/LICENSE).
