#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${DEPLOY_PATH:-/opt/project-showcase}"
cd "$APP_DIR"

if [ -n "${GHCR_TOKEN:-}" ] && [ -n "${GHCR_USER:-}" ]; then
  printf '%s' "$GHCR_TOKEN" | docker login ghcr.io -u "$GHCR_USER" --password-stdin >/dev/null
fi

if ! docker compose pull; then
  echo "WARN: docker compose pull failed; using local images" >&2
fi

docker compose up -d --remove-orphans

for attempt in $(seq 1 30); do
  if docker compose exec -T showcase node -e \
    "fetch('http://127.0.0.1:4173/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))" \
    >/dev/null 2>&1; then
    echo "Project Showcase is healthy"
    exit 0
  fi
  sleep 2
done

echo "Health check failed: Project Showcase did not become healthy" >&2
docker compose ps >&2 || true
exit 1
