#!/usr/bin/env bash
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Запустите скрипт от root (sudo bash deploy/install-host.sh)" >&2
  exit 1
fi

for cmd in docker systemctl; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "Не найдена команда ${cmd}. Установите Docker и systemd." >&2
    exit 1
  fi
done
if ! docker compose version >/dev/null 2>&1; then
  echo "Не найден плагин docker compose (docker compose version)." >&2
  exit 1
fi

SOURCE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_DIR="${DEPLOY_PATH:-/opt/project-showcase}"
DOMAIN="${APP_DOMAIN:-}"
EMAIL="${ACME_EMAIL:-}"

mkdir -p "${APP_DIR}/scripts" "${APP_DIR}/deploy"
cp "${SOURCE_DIR}/docker-compose.yml" "${APP_DIR}/docker-compose.yml"
cp "${SOURCE_DIR}/Caddyfile" "${APP_DIR}/Caddyfile"
cp "${SOURCE_DIR}/scripts/deploy-host.sh" "${APP_DIR}/scripts/deploy-host.sh"
cp "${SOURCE_DIR}/scripts/backup-db.mjs" "${APP_DIR}/scripts/backup-db.mjs"
cp "${SOURCE_DIR}/scripts/check-health.mjs" "${APP_DIR}/scripts/check-health.mjs"
cp "${SOURCE_DIR}/scripts/check-backup-age.mjs" "${APP_DIR}/scripts/check-backup-age.mjs"
cp "${SOURCE_DIR}/scripts/send-alert.mjs" "${APP_DIR}/scripts/send-alert.mjs"
cp "${SOURCE_DIR}/deploy/project-showcase.service" "${APP_DIR}/deploy/project-showcase.service"
chmod +x "${APP_DIR}/scripts/deploy-host.sh"

if [ ! -f "${APP_DIR}/.env" ]; then
  cp "${SOURCE_DIR}/.env.example" "${APP_DIR}/.env"
  if [ -n "${DOMAIN}" ]; then
    sed -i "s|^APP_DOMAIN=.*|APP_DOMAIN=${DOMAIN}|" "${APP_DIR}/.env"
  fi
  if [ -n "${EMAIL}" ]; then
    sed -i "s|^ACME_EMAIL=.*|ACME_EMAIL=${EMAIL}|" "${APP_DIR}/.env"
  fi
  if [ -z "${DOMAIN}" ] || [ -z "${EMAIL}" ]; then
    echo "Создан ${APP_DIR}/.env. Отредактируйте APP_DOMAIN и ACME_EMAIL и выполните:"
    echo "  systemctl restart project-showcase"
  fi
fi

sed "s|__APP_DIR__|${APP_DIR}|g" "${SOURCE_DIR}/deploy/project-showcase.service" \
  > /etc/systemd/system/project-showcase.service

systemctl daemon-reload
systemctl enable project-showcase.service >/dev/null
systemctl restart project-showcase.service

echo "Готово. Сервис project-showcase включён в автозапуск и запущен."
echo "Проверьте статус: systemctl status project-showcase"
echo "Логи: journalctl -u project-showcase -f"
