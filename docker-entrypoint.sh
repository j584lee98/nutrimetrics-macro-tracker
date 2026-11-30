#!/bin/sh
set -eu

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${BETTER_AUTH_URL:?BETTER_AUTH_URL is required}"
: "${BETTER_AUTH_SECRET:?BETTER_AUTH_SECRET is required}"
: "${USDA_API_KEY:?USDA_API_KEY is required}"

node node_modules/prisma/build/index.js migrate deploy
exec "$@"
