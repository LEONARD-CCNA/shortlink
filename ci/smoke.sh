#!/usr/bin/env bash
# Runs the real program: makes a key, shortens an address, follows it, restarts, and checks the count.
set -euo pipefail
export DATABASE=$(mktemp -d)/links.db PORT=8099
at=http://localhost:$PORT
shortlink() { node --disable-warning=ExperimentalWarning src/main.ts "$@"; }
key=$(shortlink key add smoke)
start() { node --disable-warning=ExperimentalWarning src/main.ts serve & pid=$!; for _ in $(seq 50); do curl -sf $at/health > /dev/null && return; sleep 0.1; done; exit 1; }
start
trap 'kill $pid 2> /dev/null || true' EXIT
code=$(curl -sf $at/api/links -H "Authorization: Bearer $key" -d '{"url":"https://example.com/page"}' | jq -r .code)
browser='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'
for _ in 1 2 3; do [ "$(curl -s -A "$browser" -o /dev/null -w '%{redirect_url}' $at/$code)" = https://example.com/page ]; done
curl -s -o /dev/null $at/$code # curl itself counts as a bot
kill $pid; wait $pid # has to stop cleanly
start
curl -sf "$at/api/links/$code/stats" -H "Authorization: Bearer $key" | jq -e '.clicks == 3 and .bots == 1 and .visitors == 1'
node ci/speed.ts $at "$key"
