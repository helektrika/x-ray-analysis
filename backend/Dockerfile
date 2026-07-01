# syntax=docker/dockerfile:1

FROM python:3.11-slim AS base

# uv binary, pulled straight from its official distroless image
COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    PYTHONUNBUFFERED=1

WORKDIR /app

# Install dependencies first (cached layer as long as pyproject.toml/uv.lock don't change)
COPY pyproject.toml uv.lock* ./
RUN uv sync --no-install-project 

# Now copy the actual application code
COPY app ./app
RUN uv sync

ENV PATH="/app/.venv/bin:$PATH"

EXPOSE 8000

# Works for both CPU-only hosts and GPU hosts started with `docker run --gpus all`
# (the PyPI torch wheel bundles its own CUDA runtime and falls back to CPU
# automatically when no GPU is visible). Device choice is also configurable
# at runtime via POST /api/device {"device": "cpu"|"gpu"|"auto"}.
CMD ["uv", "run", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--reload"]
