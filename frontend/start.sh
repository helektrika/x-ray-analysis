#!/usr/bin/env bash
# Runs the Next.js frontend locally in dev mode.
set -e
cd "$(dirname "$0")"

[ -f .env.local ] || cp .env.example .env.local
npm install
npm run dev
