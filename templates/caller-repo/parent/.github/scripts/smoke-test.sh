#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Production Build & Smoke Verification Template
# Customize this script for your product's deployment / health-check flow
# (e.g., Docker image build + HTTP `/healthz` or gRPC health check).
# Returning a non-zero exit code automatically escalates `Release` issues to `Wait`.
# ==============================================================================

echo "[smoke-test] Running production smoke verification..."

# Example 1: Standard application build / smoke command (uncomment & customize to match your project's `commands.build` / `commands.test`)
# <your-build-or-smoke-command>

# Example 2: Containerized HTTP health check (uncomment & customize as needed)
# APP_CONTAINER="smoke-app-$$"
# trap 'docker rm -f "${APP_CONTAINER}" >/dev/null 2>&1 || true' EXIT
# docker build -t app:smoke .
# docker run -d --name "${APP_CONTAINER}" -p 8080:8080 app:smoke
# for i in {1..20}; do
#   if curl -fsS http://127.0.0.1:8080/healthz >/dev/null 2>&1; then
#     echo "[smoke-test] Service reported healthy!"
#     break
#   fi
#   [ "$i" -eq 20 ] && { docker logs "${APP_CONTAINER}" || true; exit 1; }
#   sleep 1
# done

echo "[smoke-test] SUCCESS: Smoke verification passed!"
