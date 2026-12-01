# NutriMetrics Macro Tracker

Meal planning and nutrition tracking built with Next.js, React, TypeScript, Prisma, SQLite, Better Auth, and USDA FoodData Central.

## Prerequisites

- Node.js 20.9 or newer and npm
- A [USDA FoodData Central API key](https://fdc.nal.usda.gov/api-key-signup/)
- Docker and Compose (optional)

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
| `APP_PORT` | Optional Docker host port; defaults to `3000`. |

Generate a secret with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.

Keep `.env`, the database, and backups private. `BETTER_AUTH_URL` must match the browser's app origin.

## Docker

Copy `.env.example` to `.env`, set `USDA_API_KEY` and `BETTER_AUTH_SECRET`, then run:

```sh
docker compose up --build -d
docker compose logs -f app
```

Open http://localhost:3000. Compose binds to localhost; if `APP_PORT` changes, update `BETTER_AUTH_URL` to match. Recreate the container with `docker compose up -d` after changing `.env`.

The non-root container applies existing migrations on startup and stores SQLite in the `app-data` volume. Run only one app instance against the volume. `docker compose down` preserves the data; `docker compose down -v` deletes it.

## Database

Back up the database before upgrades or migrations. To import an existing database, stop the app and place a consistent SQLite backup at `/data/nutrimetrics.db` in the volume; the directory must be writable by UID 1000. Use SQLite's backup procedure rather than copying a live database.

For older databases, the meal-builder migration removes meal dates and requires unique meal names per user; rename duplicates, including Unicode-equivalent names, before migrating. The plan-serving migration assigns one serving to each existing plan meal.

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

Tests use temporary databases and mock USDA data. Install the browser with `npx playwright install chromium`.

## Deployment

The current configuration is intended for local development. Before public deployment, configure HTTPS, trusted proxy/IP handling, shared rate-limit storage, email verification, and password recovery.
