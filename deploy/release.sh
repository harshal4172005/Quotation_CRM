#!/usr/bin/env bash
set -euo pipefail
umask 077
base=/opt/quotation-crm
[[ -f "$base/.quotation-owned" && -f "$base/.env" ]]
[[ "$#" == 1 && "$1" =~ ^[a-f0-9]{40}$ ]]
revision="$1"
archive="$base/incoming/$revision.tar.gz"
release="$base/releases/$revision"
[[ -f "$archive" ]]
mkdir -p "$base/releases" "$base/backups" "$base/data" "$base/runtime/tmp" "$base/npm-cache"
exec 9>"$base/runtime/deploy.lock"
flock -x 9
export npm_config_cache="$base/npm-cache"
export TMPDIR="$base/runtime/tmp"
if [[ ! -f "$release/.installed" ]]; then
  mkdir -p "$release"
  tar -xzf "$archive" -C "$release"
  (cd "$release" && npm ci --omit=dev --ignore-scripts && npm test)
  touch "$release/.installed"
fi
old="$(readlink "$base/current" || true)"
if [[ -f "$base/data/operations.sqlite" ]]; then
  node --env-file="$base/.env" "$release/src/backup.js"
fi

stop_app() {
  local pid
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
  fi
}

start_app() {
  cd "$base"
  nohup node --env-file="$base/.env" "$base/current/src/server.js" \
    > "$base/runtime/app.log" 2>&1 < /dev/null 9>&- &
  echo "$!" > "$base/runtime/app.pid"
}

switch_to() {
  ln -sfn "$1" "$base/runtime/next-release"
  mv -Tf "$base/runtime/next-release" "$base/current"
}

stop_app
switch_to "$release"
start_app
for _ in {1..30}; do
  if curl -fsS http://127.0.0.1:8181/api/health >/dev/null 2>&1 &&
    kill -0 "$(cat "$base/runtime/app.pid")" 2>/dev/null; then
    echo "Active Git revision $revision"
    exit 0
  fi
  sleep .3
done
echo "Health check failed for $revision" >&2
stop_app
if [[ -n "$old" ]]; then
  switch_to "$old"
  start_app
fi
exit 1

