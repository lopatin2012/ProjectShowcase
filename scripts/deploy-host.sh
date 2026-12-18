#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${DEPLOY_PATH:-/opt/project-showcase}"
cd "$APP_DIR"

send_alert() {
  local subject="$1"
  local text="${2:-$1}"
  if ! docker compose run --rm --no-deps --entrypoint node backup scripts/send-alert.mjs "$subject" "$text" >/dev/null 2>&1; then
    echo "WARN: не удалось отправить алерт: $subject" >&2
  fi
}

wait_healthy() {
  for _attempt in $(seq 1 30); do
    if docker compose exec -T showcase node -e \
      "fetch('http://127.0.0.1:4173/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))" \
      >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  return 1
}

if [ -n "${GHCR_TOKEN:-}" ] && [ -n "${GHCR_USER:-}" ]; then
  printf '%s' "$GHCR_TOKEN" | docker login ghcr.io -u "$GHCR_USER" --password-stdin >/dev/null
fi

IMAGE_REF="$(docker compose config --images 2>/dev/null | head -n 1 || true)"
PREV_IMAGE_ID=""
SHOWCASE_CONTAINER="$(docker compose ps -q showcase 2>/dev/null | head -n 1 || true)"
if [ -n "$SHOWCASE_CONTAINER" ]; then
  PREV_IMAGE_ID="$(docker inspect -f '{{.Image}}' "$SHOWCASE_CONTAINER" 2>/dev/null || true)"
fi

# Safety backup before updating an already running stack.
if [ "${DEPLOY_SKIP_BACKUP:-false}" != "true" ] && [ -n "$SHOWCASE_CONTAINER" ]; then
  echo "Создание резервной копии перед обновлением..."
  if ! docker compose run --rm --no-deps --entrypoint node backup scripts/backup-db.mjs; then
    echo "ERROR: pre-deploy резервная копия не создана — обновление остановлено" >&2
    send_alert \
      "Deploy: ошибка резервной копии" \
      "Не удалось создать pre-deploy резервную копию в ${APP_DIR}; обновление остановлено."
    exit 1
  fi
fi

PULL_FAILED=0
if ! docker compose pull; then
  echo "WARN: docker compose pull failed; using local images" >&2
  PULL_FAILED=1
  send_alert \
    "Deploy: docker compose pull не удался" \
    "Не удалось скачать новые образы для ${APP_DIR}; обновление продолжено на локальных образах."
fi

if docker compose up -d --remove-orphans && wait_healthy; then
  if [ "$PULL_FAILED" -eq 1 ]; then
    echo "WARN: стек запущен на локальных образах (pull не удался)" >&2
  fi
  echo "Project Showcase is healthy"
  exit 0
fi

echo "ERROR: стек не прошёл healthcheck после обновления" >&2
docker compose ps >&2 || true

if [ -n "$PREV_IMAGE_ID" ] && [ -n "$IMAGE_REF" ] && docker image inspect "$PREV_IMAGE_ID" >/dev/null 2>&1; then
  echo "Откат на предыдущий образ ${PREV_IMAGE_ID} (${IMAGE_REF})..."
  docker tag "$PREV_IMAGE_ID" "$IMAGE_REF"
  if docker compose up -d --remove-orphans --force-recreate && wait_healthy; then
    echo "Откат выполнен: предыдущая версия снова работает." >&2
    send_alert \
      "Deploy: выполнен откат" \
      "Новая версия не прошла healthcheck; выполнен откат на предыдущий образ в ${APP_DIR}."
  else
    echo "ERROR: откат не помог — требуется ручное вмешательство" >&2
    docker compose ps >&2 || true
    send_alert \
      "Deploy: откат не помог" \
      "Новая версия и откат не прошли healthcheck в ${APP_DIR}; требуется ручное вмешательство."
  fi
else
  send_alert \
    "Deploy: ошибка запуска" \
    "Стек не запустился после обновления в ${APP_DIR}; предыдущий образ для отката недоступен."
fi
exit 1
