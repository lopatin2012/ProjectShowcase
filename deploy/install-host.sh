#!/usr/bin/env bash
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Запустите скрипт от root (sudo bash deploy/install-host.sh)" >&2
  exit 1
fi

SOURCE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_DIR="${DEPLOY_PATH:-/opt/project-showcase}"

mkdir -p "${APP_DIR}/scripts" "${APP_DIR}/deploy"
cp "${SOURCE_DIR}/docker-compose.yml" "${APP_DIR}/docker-compose.yml"
cp "${SOURCE_DIR}/Caddyfile" "${APP_DIR}/Caddyfile"
cp "${SOURCE_DIR}/scripts/deploy-host.sh" "${APP_DIR}/scripts/deploy-host.sh"
cp "${SOURCE_DIR}/scripts/backup-db.mjs" "${APP_DIR}/scripts/backup-db.mjs"
cp "${SOURCE_DIR}/scripts/check-health.mjs" "${APP_DIR}/scripts/check-health.mjs"
cp "${SOURCE_DIR}/deploy/project-showcase.service" "${APP_DIR}/deploy/project-showcase.service"
chmod +x "${APP_DIR}/scripts/deploy-host.sh"

if [ ! -f "${APP_DIR}/.env" ]; then
  cp "${SOURCE_DIR}/.env.example" "${APP_DIR}/.env"
  echo "Создан ${APP_DIR}/.env — укажите APP_DOMAIN и ACME_EMAIL перед запуском."
fi

sed "s|__APP_DIR__|${APP_DIR}|g" "${SOURCE_DIR}/deploy/project-showcase.service" \
  > /etc/systemd/system/project-showcase.service

systemctl daemon-reload
systemctl enable project-showcase.service >/dev/null
systemctl restart project-showcase.service

echo "Готово. Сервис project-showcase включён в автозапуск и запущен."
echo "Проверьте статус: systemctl status project-showcase"
echo "Логи: journalctl -u project-showcase -f"
