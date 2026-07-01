@echo off
cd /d "%~dp0\backend"

where uv >nul 2>&1
if errorlevel 1 (
    echo uv is not installed. See https://docs.astral.sh/uv/getting-started/installation/
    exit /b 1
)

uv sync
uv run uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
