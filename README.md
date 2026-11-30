# NutriMetrics Macro Tracker

## Requirements

- Node.js 20.9 or newer and npm
- A [USDA FoodData Central API key](https://fdc.nal.usda.gov/api-key-signup/)

## Technology

- Next.js, React, and TypeScript
- Prisma and SQLite
- Better Auth
- USDA FoodData Central API

Dependencies are installed from `package-lock.json`.

## Installation

1. Install dependencies: `npm install`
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

Generate a secret with:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Keep `.env`, the database, and its backups private. `BETTER_AUTH_URL` must match the browser's app origin.

## Docker

Install Docker with Compose, copy `.env.example` to `.env`, and set `USDA_API_KEY` and a stable `BETTER_AUTH_SECRET` of at least 32 characters. Compose reads these values from `.env`; the file is not included in the image. Then run:

```sh
docker compose up --build -d
docker compose logs -f app
```

Open http://localhost:3000. The container runs as a non-root user and applies existing Prisma migrations before starting; migration failures stop startup. The SQLite database is stored in the `app-data` Docker volume, not in the local development database. It persists across container rebuilds and `docker compose down`; `docker compose down -v` deletes it.

Back up the volume before upgrading or applying migrations. To use an existing database, stop the app and copy a consistent SQLite backup into the volume at `/data/nutrimetrics.db` before starting; the directory must be writable by the container's `node` user (UID 1000). Do not copy a live SQLite database without using SQLite's backup procedure. Run a single application instance against this volume.

Compose binds to localhost by default. To change the host port, set `APP_PORT` and set `BETTER_AUTH_URL` to the matching browser origin (for example, `http://localhost:3001`). Changes to `.env` require recreating the container with `docker compose up -d`. To stop without deleting data, run `docker compose down`.

## Database migrations

Back up existing databases before migrating. The earlier meal-builder migration removes meal dates and requires unique meal names per user; rename duplicate names, including Unicode-equivalent names, before migrating.

The plan-serving migration assigns one serving to each existing plan meal.

Meal food amounts accept any finite non-negative value, including zero. A zero-amount food contributes zero even when its nutrient data is missing. Values are displayed to one decimal place when not being edited; calculations and saved amounts retain their entered precision. Nutrient totals beyond the numeric range are labeled "Too large to calculate" rather than treated as missing. Unit conversions that cannot preserve a representable amount are rejected without changing the amount or unit.

Meal, plan, and custom-food builders warn before leaving with unsaved changes. Successfully saving dismisses the warning.

The meals, plans, and custom-food libraries support name searches and show 20 results per page. Every search word must appear in the name; matching is case-insensitive for ASCII letters. Search and page links can be bookmarked, and an out-of-range page returns to the last available page.

Duplicate a meal or plan from its library to open a prefilled draft; saving creates a separate item without changing the original. Plan copies initially use the same reusable meals, so edits to those meals still affect both plans. Duplicate a meal and select the new meal in the copied plan to make an independent meal variation.

The dashboard logs saved meals (with servings) and individual foods by date, defaulting to the browser's local date. Each log entry snapshots food names, amounts, and nutrient data, so later changes or deletion of the source do not alter history. Expand an entry to see its saved amounts and nutrient totals. Reusable plans continue to reflect meal edits. Remove a log entry and log it again to correct it. Set optional daily calorie, protein, carbohydrate, and fat goals; current goals are shown for every date. Missing nutrients produce unavailable or partial totals, rather than being assumed to be zero.

USDA search and food imports retry temporary connection failures and HTTP 502, 503, and 504 responses within a 16-second limit. DNS retries are spaced five seconds apart to allow transient failures to clear. A persistent DNS error indicates the server could not resolve USDA's hostname; check the server's internet and DNS configuration. USDA's default limit is 1,000 requests per hour per IP address (the demo key has lower limits); HTTP 429 indicates the limit was reached.

Search also shows your previously imported USDA foods separately from live results. Cached data may be outdated; its date is when the app first stored the food. Older foods in your saved meals are included, but older imports not present in a saved meal cannot be associated with an account. When a saved food's type is unknown, it is included with a warning because the food-type filter cannot be verified.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server. |
| `npm run build` | Create a production build. |
| `npm run start` | Start the production build. |
| `npm run typecheck` | Check TypeScript. |
| `npm run verify` | Run typecheck, production build, integration tests, and browser tests in sequence. |
| `npm run test:auth` | Run integration tests after building, using a temporary database and mock USDA data. |
| `npx playwright install chromium` | Install Chromium for browser tests. |
| `npm run test:browser` | Run browser tests for meal editing and display rounding, unsaved-change warnings, and USDA DNS errors against a temporary database and mock service (requires a production build). |
| `npm run db:generate` | Generate the Prisma client. |
| `npm run db:migrate` | Run development migrations. |
| `npm run db:studio` | Open Prisma Studio. |

## Deployment

The current configuration is intended for local development. Before public deployment, configure HTTPS, trusted proxy/IP handling, shared rate-limit storage, email verification, and password recovery.
