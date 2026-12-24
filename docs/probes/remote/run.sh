#!/bin/sh
set -eu
cd "$(dirname "$0")"
docker build -q -t hc-remote-probe . >/dev/null
for scenario in killed frozen cut core unreachable; do
  docker run -d --rm --init --name "hc-remote-$scenario" hc-remote-probe sleep 120 >/dev/null
  docker exec -d "hc-remote-$scenario" /usr/sbin/sshd
  sleep 1
  docker cp -q link.py "hc-remote-$scenario:/root/"
  { echo "$scenario"; docker exec "hc-remote-$scenario" timeout 60 python3 /root/link.py "$scenario"; } > "$scenario.log" 2>&1 &
done
wait
for scenario in killed frozen cut core unreachable; do
  docker rm -f "hc-remote-$scenario" >/dev/null
  cat "$scenario.log"
  rm "$scenario.log"
done
