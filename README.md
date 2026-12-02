# NutriMetrics Macro Tracker

Meal planning and nutrition tracking with Next.js, React, TypeScript, Prisma, MySQL, Better Auth, and USDA FoodData Central. Deployment uses Docker Compose, Caddy, and Redis; tests use Playwright.

## Prerequisites

- Node.js 20.9 or newer and npm
- A [USDA FoodData Central API key](https://fdc.nal.usda.gov/api-key-signup/)
- An SMTP account for verification, password recovery, and account deletion emails
- Docker and Compose for deployment

## Installation

```sh
npm ci
cp .env.example .env
# Configure .env, including MySQL credentials, then:
docker compose up -d --wait mysql
npm run db:deploy
npm run dev
```

Open http://localhost:3000. `npm ci` also generates the Prisma client.

## Environment variables

| Variable | Description |
| --- | --- |
| `DATABASE_URL` | MySQL URL for commands running on the host. |
| `COMPOSE_DATABASE_URL` | MySQL URL for the app container; use `mysql` as the hostname. |
| `MYSQL_DATABASE`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_ROOT_PASSWORD` | MySQL initialization settings; URLs must match the database and application credentials. |
| `MYSQL_PORT` | MySQL host port, bound to localhost; defaults to `3306`. |
| `TEST_DATABASE_URL` | MySQL admin URL for tests; requires create/drop database privileges. |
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

URL-encode special characters in MySQL URL credentials. Use strong, distinct passwords and keep `.env`, the database, and backups private. Unverified accounts must verify their email before signing in.

## Deployment

For Docker Compose, configure `.env`, including a public `DOMAIN` and `BETTER_AUTH_URL=https://<DOMAIN>`. Point DNS to the host and allow ports 80 and 443:

```sh
docker compose up --build -d
docker compose logs -f app
```

Caddy manages HTTPS; the app is also bound to `127.0.0.1:${APP_PORT:-3000}`. Compose supplies MySQL and Redis and applies Prisma migrations on startup. Recreate containers after changing `.env`. After updating Compose networking, run `docker compose down` and `docker compose up -d` to recreate the network without deleting volumes. `docker compose down -v` deletes the persistent volumes.

For a local email sink, set `COMPOSE_PROFILES=email-test`, `SMTP_HOST=mailpit`, `SMTP_PORT=1025`, `SMTP_USER=test`, and `SMTP_PASSWORD=test`; Mailpit is available at http://localhost:8025. It accepts any credentials over plaintext and is for testing only.

## Database

- MySQL 8.4 data is persisted in the Compose `mysql-data` volume. MySQL initialization variables apply only when the volume is first created.
- Compose enables `log_bin_trust_function_creators` so the application database user can install the account-deletion trigger; restrict database credentials accordingly.
- This version starts with an empty MySQL database; SQLite data is not imported. Back up the old SQLite volume separately before removing it. Historical SQLite migrations are retained in `prisma/sqlite-migrations`.
- Back up and restore MySQL using `mysqldump` and `mysql`; test restores before upgrades. Keep backups encrypted and private.
- Food-log snapshots use `schemaVersion: 1`; unversioned snapshots remain readable. Edits write version 1, copies preserve the original JSON, and unknown versions are rejected. Future schema changes must retain legacy readers and update the recent-food query if stored paths change.
- The account JSON export is not a database backup and cannot be imported. Account deletion does not erase backups or downloaded files.

## Food data

The app queries [USDA FoodData Central](https://fdc.nal.usda.gov/) for Foundation, SR Legacy, Survey (FNDDS), and Branded foods via `/fdc/v1/foods/search` and `/fdc/v1/food/{fdcId}`. Imported data is cached in MySQL and can be refreshed from Food lookup. Refresh updates the shared cache and may change live meal/plan totals, but not food-log snapshots; conflicting nutrient-basis changes are blocked.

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
| `npm run db:deploy` | Apply committed migrations. |
| `npm run db:migrate` | Create and apply development migrations; requires shadow-database privileges. |
| `npm run db:studio` | Open Prisma Studio. |

Set `TEST_DATABASE_URL` in the shell before running tests. Tests create and drop uniquely named databases on that MySQL server; use a dedicated test server and an account with create/drop privileges. They also use mock USDA data and a local SMTP sink. Install Chromium with `npx playwright install chromium`.
