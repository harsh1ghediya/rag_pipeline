#!/bin/bash
# VM startup script (Ubuntu). Runs as root on every boot; each step is skipped
# once it has been done.
set -euo pipefail

# A small VM needs some swap to build the app.
if [ ! -f /swapfile ]; then
    fallocate -l 2G /swapfile
    chmod 600 /swapfile
    mkswap /swapfile
    echo "/swapfile none swap sw 0 0" >> /etc/fstab
fi
swapon -a

if ! docker compose version &> /dev/null; then
    apt-get update
    DEBIAN_FRONTEND=noninteractive apt-get install -y docker.io docker-compose-v2
fi
