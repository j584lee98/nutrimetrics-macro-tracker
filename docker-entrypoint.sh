#!/bin/sh
set -eu

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${BETTER_AUTH_URL:?BETTER_AUTH_URL is required}"
: "${BETTER_AUTH_SECRET:?BETTER_AUTH_SECRET is required}"
: "${USDA_API_KEY:?USDA_API_KEY is required}"
: "${REDIS_URL:?REDIS_URL is required}"
: "${SMTP_HOST:?SMTP_HOST is required}"
: "${SMTP_PORT:?SMTP_PORT is required}"
: "${SMTP_USER:?SMTP_USER is required}"
: "${SMTP_PASSWORD:?SMTP_PASSWORD is required}"
: "${EMAIL_FROM:?EMAIL_FROM is required}"

node node_modules/prisma/build/index.js migrate deploy
exec "$@"
