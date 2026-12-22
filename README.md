# CubingClubs.net

[CubingClubs.net](https://cubingclubs.net) helps people find local speedcubing
clubs. Visitors can browse a map or directory, see meeting details and contact
a club. Club owners can create an account and manage their listing.

This repository contains the website, its API and the Worker that sends
submission reminders. You can run a local copy or adapt it for your own site.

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

## Maintainer releases

The live site deploys with the `ship` tool from the maintainer's machine, using
`ship.json` and `launch-checks.mjs`. `ship` is not part of this repository. To
deploy your own copy, use the Wrangler steps below.

## Deploy your own copy

You need a Cloudflare account and Node 22.13 or newer.

1. Log in to Wrangler:

   ```sh
   npx wrangler@4 login
   ```

2. Create a D1 database:

   ```sh
   npx wrangler@4 d1 create cubingclubs
   ```

   Then edit `wrangler.toml`: set `name` to your Pages project, set the
   top-level `database_name` to `cubingclubs` and its `database_id` to the id
   printed above, and point the preview binding at your own preview database
   (or delete the preview binding if you do not use previews). The commands
   below use the database name `cubingclubs`.

3. Load the schema into the new database:

   ```sh
   npx wrangler@4 d1 execute cubingclubs --remote --file=schema.sql
   ```

4. Create the Pages project and deploy:

   ```sh
   npx wrangler@4 pages project create cubingclubs --production-branch main
   npx wrangler@4 pages deploy public --project-name cubingclubs --branch main --commit-dirty=true
   ```

5. Under **Workers & Pages -> cubingclubs -> Settings -> Variables and
   Secrets**, add:

   - `APP_URL`: your site URL, for example `https://your-site.example`
   - `TURNSTILE_SECRET`: your Cloudflare Turnstile secret
   - `TURNSTILE_SITEKEY`: your Turnstile site key (the HTML carries the
     cubingclubs.net key; the middleware replaces it when this is set)
   - `RESEND_API_KEY`: Resend API key for verification, reset and reminder mail
   - `EMAIL_FROM`: sender address on a domain verified with Resend
   - Optional web push: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`,
     `VAPID_SUBJECT`
   - Optional calendar sync: `SCC_SYNC_SECRET`, `SCC_CLUB_ID`

   Redeploy after adding bindings or variables.

6. Sign up at `/signup` to create the first account, then make it an admin:

   ```sh
   npx wrangler@4 d1 execute cubingclubs --remote --command="UPDATE users SET is_admin = 1, email_verified = 1 WHERE email = 'you@example.com'"
   ```

7. Optional: deploy the reminder Worker. Replace the database id and settings
   in `cubingclubs-reminders/wrangler.toml` first, then add its secret and
   deploy:

   ```sh
   cd cubingclubs-reminders
   npx wrangler@4 secret put RESEND_API_KEY
   npx wrangler@4 deploy
   ```

   Its cron runs daily at 15:00 UTC and exposes its heartbeat at `/api/status`.

## Local development

```sh
cp .dev.vars.example .dev.vars
npx wrangler@4 d1 execute globalcubing --local --file=schema.sql
npx wrangler@4 pages dev --port 8788
```

`globalcubing` is the database name in the checked-in `wrangler.toml`; use the
name you configured there if you changed it.
`.dev.vars.example` uses Cloudflare's always-pass Turnstile test keys so forms work on localhost. Email
sends fail until `RESEND_API_KEY` and `EMAIL_FROM` are filled in. The local
database lives under `.wrangler/` (gitignored).

## Run the tests

```sh
node scripts/verify-ssr.mjs && node --test tests/*.test.mjs
```

The tests run the real Functions against an in-memory SQLite copy of the schema
(`tests/schema.sql`) with stubbed Turnstile and Resend calls. They need no
Cloudflare account.

## Customize your copy

- Search for `cubingclubs.net` and `cubingclubs@gmail.com` to update the domain,
  canonical URLs, sitemap, calendar links, email text and contact address.
- Update `WWW_HOST` and `APEX_HOST` in `functions/_middleware.js`. The
  middleware marks every `*.pages.dev` host as `noindex`, so use a custom domain
  for the public site.
- Replace `BASEMAP_KEY` in `public/index.html` with your own free CARTO key.
- Replace the Turnstile site key in `public/*.html` and `PROD_SITEKEY` in
  `functions/_middleware.js`, or set `TURNSTILE_SITEKEY` in production as above.
- Replace the D1 database ids and names in `wrangler.toml` and
  `cubingclubs-reminders/wrangler.toml`.
- Delete or edit `ship.json` and `launch-checks.mjs` if you do not use the
  maintainer deploy tools.

## Accounts

People sign up at `/signup`. Admins are existing accounts with `is_admin = 1`;
an admin can create accounts and approve clubs from `/admin`. There is no
secret-header bootstrap.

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
