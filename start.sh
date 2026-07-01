#!/usr/bin/env bash
# Runs the backend locally (without Docker) using uv.
set -e
cd "$(dirname "$0")/backend"

command -v uv >/dev/null 2>&1 || {
  echo "uv is not installed. See https://docs.astral.sh/uv/getting-started/installation/"
  exit 1
}

uv sync
uv run uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
