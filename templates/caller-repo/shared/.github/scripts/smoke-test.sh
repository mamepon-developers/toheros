#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Production Build & Smoke Verification Template
# Usage:
#   ./.github/scripts/smoke-test.sh --role <parent|child>
# Customize this script for your product's deployment / health-check flow
# (e.g., Docker image build + HTTP `/healthz` or gRPC health check).
# Returning a non-zero exit code automatically escalates `Release` issues to `Wait`.
# ==============================================================================

usage() {
  echo "Usage: $0 --role <parent|child>" >&2
}

ROLE=""

while [ $# -gt 0 ]; do
  case "$1" in
    --role)
      if [ $# -lt 2 ]; then
        echo "Error: --role requires a value (parent or child)." >&2
        usage
        exit 1
      fi
      ROLE="$2"
      shift 2
      ;;
    --role=*)
      ROLE="${1#--role=}"
      shift
      ;;
    -*)
      echo "Error: Unknown option: $1" >&2
      usage
      exit 1
      ;;
    *)
      echo "Error: Unexpected argument: $1" >&2
      usage
      exit 1
      ;;
  esac
done

if [ "$ROLE" != "parent" ] && [ "$ROLE" != "child" ]; then
  if [ -z "$ROLE" ]; then
    echo "Error: --role <parent|child> is required." >&2
  else
    echo "Error: Invalid --role value '${ROLE}' (expected 'parent' or 'child')." >&2
  fi
  usage
  exit 1
fi

echo "[smoke-test] Running production smoke verification (role: ${ROLE})..."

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
