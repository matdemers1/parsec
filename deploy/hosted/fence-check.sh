#!/usr/bin/env bash
# Run on the hosted box (PARSEC-T-25.2). It should reach the internet and nothing of the operator's: not the home
# LAN, not nebula, not another tailnet device. tag:parsec-prod may only be reached (on 22), never reach out. Each line
# says what was tried. FENCE_TARGETS lists host:port pairs that must stay out of reach (the home LAN, nebula, other
# tailnet devices); it lives in the private ops repository, not here. Each line says what was tried; anything marked LEAK is a hole in the ACL or the box's firewall.
set -u
ok=0
try() { # name, command (succeeds = reachable)
  if timeout 5 bash -c "$2" >/dev/null 2>&1; then echo "LEAK  $1"; ok=1; else echo "ok    $1 (blocked)"; fi
}
want() {
  if timeout 8 bash -c "$2" >/dev/null 2>&1; then echo "ok    $1"; else echo "FAIL  $1"; ok=1; fi
}
want "the internet (ghcr.io)" "curl -fsS -o /dev/null https://ghcr.io/v2/"
for t in ${FENCE_TARGETS:-}; do try "tailnet/LAN $t" "nc -z -w3 ${t%:*} ${t#*:}"; done
[ -n "${FENCE_TARGETS:-}" ] || { echo "FAIL  no FENCE_TARGETS (host:port list, from the private ops repo): nothing was checked"; ok=1; }
exit $ok
