#!/bin/bash
# Usage, on the server: ~/rag/deploy/update.sh
# Pulls the latest code, then builds and (re)starts the app. The database and
# uploads live in Docker volumes and are kept.
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -f .env ]; then
    echo "deploy/.env is missing. Create it with make-env.js and copy it here (see deploy/README.md)." >&2
    exit 1
fi

git pull --ff-only
sudo docker compose up --detach --build --wait
sudo docker image prune --force > /dev/null

echo "Running: https://$(sed -n "s/^DOMAIN='\(.*\)'/\1/p" .env)"
