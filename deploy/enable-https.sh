#!/usr/bin/env bash
set -euo pipefail
umask 077
base=/opt/quotation-crm
host=quotations.140.245.195.222.sslip.io
site=/etc/nginx/sites-available/quotation-crm
service=p3q-quotation.service
cert=/etc/letsencrypt/live/quotation-crm
[[ -f "$base/.quotation-owned" && -f "$base/.env" && -L "$base/current" && ! -L "$base/data" ]]
[[ "$(readlink /etc/nginx/sites-enabled/quotation-crm)" == "$site" ]]
sudo test -s "$cert/fullchain.pem"
sudo test -s "$cert/privkey.pem"
exec 9>"$base/runtime/deploy.lock"
flock -x 9

if ! getent passwd p3q-quotation >/dev/null; then
  sudo useradd --system --user-group --no-create-home --home-dir "$base" --shell /usr/sbin/nologin p3q-quotation
fi
sudo setfacl -m u:p3q-quotation:--x,u:www-data:--x "$base"
sudo setfacl -m u:p3q-quotation:--x "$base/releases"
sudo setfacl -m u:p3q-quotation:rwx "$base/backups"
sudo setfacl -R -m u:p3q-quotation:rX "$(readlink -f "$base/current")"
sudo install -m 644 "$base/current/deploy/$service" "/etc/systemd/system/$service"
sudo systemctl daemon-reload

if [[ -f "$base/runtime/app.pid" ]]; then
  read -r pid < "$base/runtime/app.pid"
  if [[ "$pid" =~ ^[0-9]+$ && -r "/proc/$pid/cmdline" ]] &&
    tr '\0' '\n' < "/proc/$pid/cmdline" | grep -Fxq "$base/current/src/server.js"; then
    kill "$pid"
    for _ in {1..30}; do
      if ! kill -0 "$pid" 2>/dev/null; then break; fi
      if [[ "$(awk '{print $3}' "/proc/$pid/stat" 2>/dev/null || true)" == Z ]]; then break; fi
      sleep .2
    done
  fi
  rm -f -- "$base/runtime/app.pid"
fi

sudo chown -R p3q-quotation:p3q-quotation "$base/data"
sed -E 's@^PUBLIC_ORIGIN=.*$@PUBLIC_ORIGIN=https://quotations.140.245.195.222.sslip.io@' "$base/.env" > "$base/runtime/env-next"
grep -Fxq "PUBLIC_ORIGIN=https://$host" "$base/runtime/env-next"
mv -Tf "$base/runtime/env-next" "$base/.env"
sudo systemctl restart "$service"
for _ in {1..30}; do
  if curl -fsS http://127.0.0.1:8181/api/health >/dev/null 2>&1; then break; fi
  sleep .3
done
curl -fsS http://127.0.0.1:8181/api/health
sudo systemctl enable "$service"

sudo cp "$site" "$base/runtime/nginx-previous.conf"
sudo install -m 644 "$base/current/deploy/nginx-https.conf" "$site"
if ! sudo nginx -t; then
  sudo install -m 644 "$base/runtime/nginx-previous.conf" "$site"
  exit 1
fi
sudo systemctl reload nginx
for _ in {1..15}; do
  if curl --resolve "$host:443:127.0.0.1" -fsS "https://$host/api/health" >/dev/null 2>&1; then break; fi
  sleep .3
done
curl --resolve "$host:443:127.0.0.1" -fsS "https://$host/api/health"
printf '\nPublic origin: https://%s/\n' "$host"
