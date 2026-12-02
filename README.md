# NutriMetrics Macro Tracker

Meal planning and nutrition tracking with Next.js, React, TypeScript, Prisma, SQLite, Better Auth, and USDA FoodData Central. Deployment uses Docker Compose, Caddy, and Redis; tests use Playwright.

## Prerequisites

- Node.js 20.9 or newer and npm
- A [USDA FoodData Central API key](https://fdc.nal.usda.gov/api-key-signup/)
- An SMTP account for verification, password recovery, and account deletion emails
- Docker and Compose for deployment

## Installation

```sh
npm ci
cp .env.example .env
# Configure .env, then:
npm run db:migrate
npm run dev
```

Open http://localhost:3000. `npm ci` also generates the Prisma client.

## Environment variables

| Variable | Description |
| --- | --- |
| `DATABASE_URL` | SQLite URL; `file:./dev.db` resolves to `prisma/dev.db`. |
| `USDA_API_KEY` | FoodData Central API key. |
| `BETTER_AUTH_URL` | Browser-visible app origin. |
| `BETTER_AUTH_SECRET` | Stable random secret of at least 32 characters. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` | SMTP host, port (default `587`), and implicit TLS (`true`/`false`). |
| `SMTP_USER`, `SMTP_PASSWORD` | SMTP credentials. |
| `EMAIL_FROM` | Verified sender address and optional display name. |
| `REDIS_URL` | Optional outside Compose; without it, rate limits are process-local. |
| `TRUSTED_PROXY_IPS` | Comma-separated trusted proxy addresses; Compose configures Caddy. |
| `DOMAIN` | Caddy hostname; defaults to `localhost`. |
| `APP_PORT` | Compose localhost port; defaults to `3000`. |

Generate a secret with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.

Keep `.env`, the database, and backups private. Unverified accounts must verify their email before signing in.

## Deployment

For Docker Compose, configure `.env`, including a public `DOMAIN` and `BETTER_AUTH_URL=https://<DOMAIN>`. Point DNS to the host and allow ports 80 and 443:

```sh
docker compose up --build -d
docker compose logs -f app
```

Caddy manages HTTPS; the app is also bound to `127.0.0.1:${APP_PORT:-3000}`. Compose supplies Redis and applies Prisma migrations on startup. Recreate containers after changing `.env`. After updating Compose networking, run `docker compose down` and `docker compose up -d` to recreate the network without deleting volumes. `docker compose down -v` deletes the persistent volumes.

For a local email sink, set `COMPOSE_PROFILES=email-test`, `SMTP_HOST=mailpit`, `SMTP_PORT=1025`, `SMTP_USER=test`, and `SMTP_PASSWORD=test`; Mailpit is available at http://localhost:8025. It accepts any credentials over plaintext and is for testing only.

## Database

- SQLite is supported for a single app instance, persisted in the Compose `app-data` volume. Multi-instance deployment requires revisiting the database and shared rate-limit storage together.
- Use SQLite's backup procedure before upgrades. To restore, stop the app and place the backup at `/data/nutrimetrics.db`; the directory must be writable by UID 1000.
- Before migrating older databases, resolve duplicate meal names, including Unicode-equivalent names. The meal migration removes dates; the plan-serving migration defaults existing servings to one.
- Food-log snapshots use `schemaVersion: 1`; unversioned snapshots remain readable. Edits write version 1, copies preserve the original JSON, and unknown versions are rejected. Future schema changes must retain legacy readers and update the recent-food query if stored paths change.
- The account JSON export is not a database backup and cannot be imported. Account deletion does not erase backups or downloaded files.

## Food data

The app queries [USDA FoodData Central](https://fdc.nal.usda.gov/) for Foundation, SR Legacy, Survey (FNDDS), and Branded foods via `/fdc/v1/foods/search` and `/fdc/v1/food/{fdcId}`. Imported data is cached in SQLite and can be refreshed from Food lookup. Refresh updates the shared cache and may change live meal/plan totals, but not food-log snapshots; conflicting nutrient-basis changes are blocked.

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

Tests use temporary databases, mock USDA data, and a local SMTP sink. Install Chromium with `npx playwright install chromium`.
