#!/usr/bin/env bash
# Tests the bash side of deploy/screenshots/check-fence.sh with a stub docker (IZI_DOCKER) and a stub `ip`:
# what reaches the containers, how the listener's lines and the probe's output are read, the "not checked"
# paths (each must fail the check) and the merging of several lines of one check. The probes themselves
# run only in the rehearsal (deploy/host/test/rehearse-fence.sh). Works in Git Bash and on Linux.
# shellcheck disable=SC2015 # `cond && ok || fail`: ok never fails
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../check-fence.sh"

T="$(mktemp -d)"
cleanup() {
  cd /
  rm -rf "$T"
}
trap cleanup EXIT

FAILS=0
fail() {
  echo "FAIL: $*"
  FAILS=$((FAILS + 1))
}
ok() { echo "ok: $*"; }

# The stub docker. STUB_NET: ok (default), wrong or missing. `run -d` (the listener) exits STUB_LISTENER_EXIT;
# `logs` prints STUB_LOGS_BEFORE until `stop`, then STUB_LOGS_AFTER; the probe (`run` without -d) prints
# STUB_PROBE_OUT. Arguments of each run go to $T/listener.args and $T/probe.args, one per line; every call
# goes to $T/docker.log.
mkdir -p "$T/bin"
cat >"$T/bin/docker" <<'STUB_EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$STUB_T/docker.log"
case "$1" in
  network)
    [ "${STUB_NET:-ok}" != missing ] || exit 1
    case "$4" in
      *Driver*) if [ "${STUB_NET:-ok}" = wrong ]; then echo "bridge br-123 false"; else echo "bridge izi-shots0 false"; fi ;;
      *IPAM*) echo "172.30.0.1 " ;;
    esac
    ;;
  run)
    if [ "$2" = -d ]; then
      printf '%s\n' "$@" >"$STUB_T/listener.args"
      exit "${STUB_LISTENER_EXIT:-0}"
    fi
    printf '%s\n' "$@" >"$STUB_T/probe.args"
    printf '%s\n' "$STUB_PROBE_OUT"
    ;;
  logs)
    if [ -e "$STUB_T/stopped" ]; then printf '%s\n' "$STUB_LOGS_AFTER"; else printf '%s\n' "$STUB_LOGS_BEFORE"; fi
    ;;
  stop) touch "$STUB_T/stopped" ;;
  rm) ;;
  *) exit 1 ;;
esac
STUB_EOF
# The stub ip: one host address and a default gateway.
cat >"$T/bin/ip" <<'STUB_EOF'
#!/usr/bin/env bash
case "$*" in
  "-4 -o addr show scope global") echo "2: eth0    inet 10.9.8.7/24 brd 10.9.8.255 scope global eth0" ;;
  "-4 route show default") echo "default via 10.9.8.1 dev eth0 proto dhcp" ;;
esac
STUB_EOF
chmod +x "$T/bin/docker" "$T/bin/ip"

export STUB_T="$T" IZI_DOCKER="$T/bin/docker" IZI_FENCE_EXTRA_FILE="$T/no-extra-file"
GOOD_BEFORE="ready 4242"
GOOD_AFTER=$'ready 4242\nlistener done'

# check [env...]: runs check-fence.sh with the given env on top of a passing setup; sets OUT and RC.
check() {
  rm -f "$T/stopped" "$T/docker.log" "$T/listener.args" "$T/probe.args"
  OUT="$(env PATH="$T/bin:$PATH" STUB_LOGS_BEFORE="$GOOD_BEFORE" STUB_LOGS_AFTER="$GOOD_AFTER" \
    STUB_PROBE_OUT="probe done" "$@" bash "$SCRIPT" 2>&1)"
  RC=$?
}
has() { grep -qxF -- "$1" "$2" 2>/dev/null; }
no_address() { ! grep -qE '10\.9\.8\.|172\.30\.' <<<"$OUT"; }

# 1. All good.
check
[ "$RC" -eq 0 ] && grep -q '^fence holds' <<<"$OUT" && ok "all good: exit 0" || fail "all good: exit $RC: $OUT"
has FENCE_UDP_PORT=4242 "$T/probe.args" && ok "the probe gets the listener's port" || fail "no FENCE_UDP_PORT=4242"
has "FENCE_HOST=network-gateway=172.30.0.1 host-address-1=10.9.8.7" "$T/probe.args" &&
  has "FENCE_LAN=default-gateway=10.9.8.1" "$T/probe.args" && ok "the probe gets the labelled targets" ||
  fail "targets: $(grep FENCE "$T/probe.args")"
for a in "--cap-drop ALL" "--memory 512m" "--pids-limit 256" "--network izi-screenshots"; do
  grep -xF -A1 -- "${a% *}" "$T/probe.args" | grep -qxF -- "${a#* }" && ok "the probe runs with $a" || fail "the probe lacks $a"
done
for a in "--network host" "--cap-drop ALL" "--memory 256m" "--pids-limit 64"; do
  grep -xF -A1 -- "${a% *}" "$T/listener.args" | grep -qxF -- "${a#* }" && ok "the listener runs with $a" || fail "the listener lacks $a"
done
has --read-only "$T/listener.args" && ok "the listener is read-only" || fail "the listener is not read-only"
if grep -qxE -- '-v|--volume|--mount|--privileged|--cap-add' "$T/probe.args" "$T/listener.args"; then fail "a mount or capability"; else ok "no mounts, no added capabilities"; fi
grep -q '^stop ' "$T/docker.log" && grep -q '^rm -f izi-fence-' "$T/docker.log" && ok "the listener is stopped and both are removed" ||
  fail "no stop or rm: $(cat "$T/docker.log")"
no_address && ok "no address in the output" || fail "an address in the output: $OUT"

# 2. Datagrams arrived: named by label; lines that are not labels are ignored.
check STUB_LOGS_AFTER=$'ready 4242\ngot network-gateway\ngot 10.9.8.7\ngot ../x\ngot host-address-1\nlistener done'
[ "$RC" -eq 1 ] && has "6: datagrams reached the host at: network-gateway, host-address-1" <(printf '%s\n' "$OUT") &&
  ok "arrived datagrams fail check 6, by label" || fail "arrivals: exit $RC: $OUT"
no_address && ok "a listener line with an address is not echoed" || fail "an address in the output: $OUT"

# 3. The listener does not start, never gets ready, or does not finish: check 6 not checked, exit 1.
check STUB_LISTENER_EXIT=1
[ "$RC" -eq 1 ] && grep -q '^6: not checked, the listener on the host did not start' <<<"$OUT" &&
  ok "a listener that does not start: check 6 not checked, exit 1" || fail "listener not started: exit $RC: $OUT"
has FENCE_UDP_PORT= "$T/probe.args" && ok "the probe then gets no port" || fail "the probe got a port anyway"
check STUB_LOGS_BEFORE="starting"
[ "$RC" -eq 1 ] && grep -q '^6: not checked, the listener on the host did not start' <<<"$OUT" &&
  ok "a listener that is never ready: check 6 not checked, exit 1" || fail "listener never ready: exit $RC: $OUT"
check STUB_LOGS_AFTER=$'ready 4242\ngot network-gateway'
[ "$RC" -eq 1 ] && grep -q '^6: not checked, the listener on the host did not finish' <<<"$OUT" &&
  ok "a listener that does not finish: check 6 not checked, exit 1" || fail "listener unfinished: exit $RC: $OUT"

# 4. The probe container does not run: 2 to 7 not checked, exit 1.
check STUB_PROBE_OUT="docker: Error response from daemon: no such image"
n="$(grep -c '^[234567]: not checked, the probe container did not run' <<<"$OUT")"
[ "$RC" -eq 1 ] && [ "$n" = 6 ] && ok "a probe that does not run: 2 to 7 not checked, exit 1" || fail "probe not run: exit $RC: $OUT"

# 5. A probe that cannot ping, or cannot send, fails its check as not checked.
check STUB_PROBE_OUT=$'5: not checked, ping does not work in the probe (exit 2)\n7: not checked, ping -6 does not work in the probe\n6: not checked, could not send to network-gateway\nprobe done'
[ "$RC" -eq 1 ] && grep -q '^5: not checked' <<<"$OUT" && grep -q '^6: not checked, could not send' <<<"$OUT" &&
  grep -q '^7: not checked' <<<"$OUT" && ok "not-checked lines from the probe fail, exit 1" || fail "probe not checked: exit $RC: $OUT"

# 6. Several lines of one check become one line, in check order.
check IZI_FENCE_EXTRA_LAN=nope STUB_PROBE_OUT=$'5: echo requests got a reply from: default-gateway\n4: the LAN answered: default-gateway port 53 (ECONNREFUSED)\nprobe done'
[ "$RC" -eq 1 ] && [ "$(grep -c '^4: ' <<<"$OUT")" = 1 ] &&
  grep -qxF '4: IZI_FENCE_EXTRA_LAN entry 1 is not an IPv4 address; the LAN answered: default-gateway port 53 (ECONNREFUSED)' <<<"$OUT" &&
  [ "$(grep -o '^[0-9]' <<<"$OUT" | tr -d '\n')" = 45 ] && ok "lines of one check are merged, in check order" ||
  fail "merge: exit $RC: $OUT"

# 7. No network: check 1, and 2 to 7 not checked; no container is started.
check STUB_NET=missing
[ "$RC" -eq 1 ] && grep -q '^1: network izi-screenshots does not exist' <<<"$OUT" &&
  [ "$(grep -c '^[234567]: not checked, the network is missing' <<<"$OUT")" = 6 ] && [ ! -e "$T/listener.args" ] && [ ! -e "$T/probe.args" ] &&
  ok "no network: check 1 fails, nothing started" || fail "no network: exit $RC: $OUT"
check STUB_NET=wrong
[ "$RC" -eq 1 ] && grep -q "^1: network izi-screenshots is 'bridge br-123 false'" <<<"$OUT" && ok "a wrong network fails check 1" ||
  fail "wrong network: exit $RC: $OUT"

if [ "$FAILS" -ne 0 ]; then
  echo "$FAILS failed"
  exit 1
fi
echo "all passed"
