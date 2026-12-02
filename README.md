# NutriMetrics Macro Tracker

Meal planning and nutrition tracking built with Next.js, React, TypeScript, Prisma, SQLite, Better Auth, and USDA FoodData Central.

## Prerequisites

- Node.js 20.9 or newer and npm
- A [USDA FoodData Central API key](https://fdc.nal.usda.gov/api-key-signup/)
- An SMTP account for verification, password recovery, and account deletion emails
- Docker and Compose for deployment

## Installation

1. Install dependencies: `npm ci`
2. Copy `.env.example` to `.env` and configure the variables below.
3. Create or update the database: `npm run db:migrate`
4. Start the development server: `npm run dev`
5. Open http://localhost:3000.

## Environment variables

| Variable | Description |
| --- | --- |
| `DATABASE_URL` | SQLite URL; `file:./dev.db` uses `prisma/dev.db`. |
| `USDA_API_KEY` | USDA FoodData Central API key. |
| `BETTER_AUTH_URL` | App origin; defaults to `http://localhost:3000` in `.env.example`. |
| `BETTER_AUTH_SECRET` | Stable, private random secret of at least 32 characters. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` | SMTP server, port (default `587`), and TLS mode (`true` for implicit TLS). |
| `SMTP_USER`, `SMTP_PASSWORD` | SMTP credentials. |
| `EMAIL_FROM` | Verified sender address and optional display name. |
| `REDIS_URL` | Optional shared development rate-limit store; Compose supplies its Redis service automatically. Without it, rate limits are process-local. |
| `TRUSTED_PROXY_IPS` | Comma-separated trusted proxy addresses for local/custom deployments. Compose configures its Caddy proxy. |
| `DOMAIN` | Public hostname for Caddy HTTPS; defaults to `localhost`. |
| `APP_PORT` | Optional Docker host port; defaults to `3000`. |

Generate a secret with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.

Keep `.env`, the database, and backups private. `BETTER_AUTH_URL` must match the browser's app origin. New accounts and existing unverified accounts must verify their email before signing in.

## Docker

Copy `.env.example` to `.env`, configure the required credentials and a public `DOMAIN`, then run:

```sh
docker compose up --build -d
docker compose logs -f app
```

Point the domain's DNS records to the host and allow inbound ports 80 and 443. Caddy obtains and renews HTTPS certificates automatically; set `BETTER_AUTH_URL` to `https://<DOMAIN>`. Compose also binds the app to localhost on port 3000 by default for local administration. If `APP_PORT` changes, update the local URL accordingly. Recreate containers with `docker compose up -d` after changing `.env`.

The non-root app container requires Redis and SMTP configuration, applies existing migrations on startup, and stores SQLite in the `app-data` volume. Redis provides shared rate-limit storage; the database deployment remains single-instance. Caddy and Redis are not exposed publicly. `docker compose down` preserves application, Redis, and Caddy data; `docker compose down -v` deletes the volumes.

For local development, email delivery still requires SMTP configuration. To run the container stack with a local email sink instead, set `COMPOSE_PROFILES=email-test` and `SMTP_HOST=mailpit`, `SMTP_PORT=1025`, `SMTP_USER=test`, and `SMTP_PASSWORD=test`; inspect messages at http://localhost:8025.

## Database

Back up the database before upgrades or migrations. To import an existing database, stop the app and place a consistent SQLite backup at `/data/nutrimetrics.db` in the volume; the directory must be writable by UID 1000. Use SQLite's backup procedure rather than copying a live database.

For older databases, back up before migrating. The meal-builder migration removes meal dates and requires unique meal names per user; rename duplicates, including Unicode-equivalent names, before migrating. The plan-serving migration assigns one serving to each existing plan meal. Existing accounts with unverified email addresses must verify before they can sign in.

Signed-in users can download a JSON export or request account deletion from Options. Deletion requires a password and email confirmation in the signed-in browser; existing backups and downloaded files are not erased. The export contains profile data, stored preferences, foods, meals, plans, nutrient overrides, and food-log snapshots; it excludes credentials and sessions. `null` preferences indicate app defaults. The export is not a database backup and cannot currently be imported.

The daily tracker can edit logged amounts or servings, duplicate entries, append the previous day's log, and log recently used individual foods again. These actions use the stored snapshots, even if the original food or meal has changed or been deleted.

New food-log snapshots use `schemaVersion: 1`. Unversioned legacy snapshots are read as version 1 without rewriting stored history; edits write version 1, while copies retain the original JSON. Unknown versions are rejected. Future schema changes must retain legacy readers and update the recent-food query for any changed stored paths.

Saved USDA search results show when data was last fetched, or an unknown fetch date for older records. Refresh them from Food lookup; the shared cache and live meal and plan totals may change for all users, but logged snapshots do not. A refresh is blocked if a changed nutrient basis conflicts with saved meal entries or overrides.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server. |
| `npm run build` | Create a production build. |
| `npm run start` | Start the production build. |
| `npm run typecheck` | Check TypeScript. |
| `npm run verify` | Run typecheck, production build, integration tests, and browser tests in sequence. |
| `npm run test:auth` | Run integration tests (requires a production build). |
| `npm run test:browser` | Run browser tests (requires a production build and Playwright Chromium). |
| `npm run db:generate` | Generate the Prisma client. |
| `npm run db:migrate` | Run development migrations. |
| `npm run db:studio` | Open Prisma Studio. |

Tests use temporary databases, mock USDA data, and a local SMTP sink. Browser coverage includes food logging, custom foods, meal plans, and narrow-screen workflows. Install the browser with `npx playwright install chromium`.
