#!/usr/bin/env bash
# Rehearses the screenshots fence with real Docker and iptables on a throwaway Linux machine with
# passwordless sudo (CI's Ubuntu runner). It builds the screenshots image, runs izi-screenshots-net through
# sudo and proves that deploy/screenshots/check-fence.sh passes, and that it fails naming the right checks
# once a rule is gone: TCP (3, 4), ICMP (5), UDP (6), IPv6 (7), and an ACCEPT put ahead of DOCKER-USER in
# FORWARD (4, 5). It also restarts Docker, re-creates the network and turns ufw on, reloads and resets
# it, to show what each does to the fence. It prints the rules and every check's output for the CI log.
#
# A network namespace with an address in 192.168.0.0/16 stands in for a LAN machine (the runner's own
# gateway may drop these ports whatever the rules say), and is added to checks 4 and 5 with
# IZI_FENCE_EXTRA_LAN; its kernel refuses TCP and answers pings.
# The extra fence file (/etc/izi-crawler/screenshots-fence-extra) is rehearsed with github.com's address,
# which answers on 443: listed it is closed, its rule deleted by hand fails check 4, taken out its rule
# goes. The file is removed again at the end.
#
# Never run it on the mini PC or any machine that matters: it deletes fence rules, restarts Docker and
# resets ufw. It refuses to start where the fence exists or ufw is active.
# Exits 0 with "skipped" where it cannot run (not Linux, no passwordless sudo, no Docker), unless
# IZI_REHEARSAL_REQUIRED=1 (CI), which makes that a failure.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"
NET_SCRIPT="$REPO/deploy/host/izi-screenshots-net"
CHECK="$REPO/deploy/screenshots/check-fence.sh"
IMAGE=izi-crawler-screenshots:local
NETWORK=izi-screenshots
TAG=izi-screenshots-fence
LAN_NS=izi-fence-lan
LAN_IF=izi-lan0
LAN_HOST=192.168.255.249
LAN_PEER=192.168.255.250
EXTRA_FILE=/etc/izi-crawler/screenshots-fence-extra

# CI sets IZI_REHEARSAL_REQUIRED=1, so a runner that cannot rehearse fails the step instead of passing it.
skip() {
  if [ "${IZI_REHEARSAL_REQUIRED:-}" = 1 ]; then
    echo "FAIL: cannot rehearse here ($*), and IZI_REHEARSAL_REQUIRED=1" >&2
    exit 1
  fi
  echo "skipped: $*"
  exit 0
}
[ "$(uname -s)" = Linux ] || skip "not Linux"
sudo -n true 2>/dev/null || skip "no passwordless sudo"
docker info >/dev/null 2>&1 || skip "Docker is not reachable"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}
ok() { echo "ok: $*"; }
step() { printf '\n== %s\n' "$*"; }

# Refuse anything that looks like a real host.
if docker network inspect "$NETWORK" >/dev/null 2>&1; then fail "network $NETWORK exists; refusing to run"; fi
if sudo iptables -w -S INPUT | grep -q "$TAG"; then fail "fence rules exist in INPUT; refusing to run"; fi
if sudo iptables -w -S DOCKER-USER 2>/dev/null | grep -q "$TAG"; then fail "fence rules exist in DOCKER-USER; refusing to run"; fi
if command -v ufw >/dev/null 2>&1 && sudo ufw status | grep -q '^Status: active'; then fail "ufw is active; refusing to run"; fi
if sudo test -e "$EXTRA_FILE"; then fail "$EXTRA_FILE exists; refusing to run"; fi

ufw_touched=0
made_etc_dir=0

# remove_tagged <cmd> <table> <chain>: deletes every fence rule (either tag), by number, last first.
remove_tagged() {
  local n
  for n in $(sudo "$1" -w -t "$2" -L "$3" -n --line-numbers 2>/dev/null | awk -v t="$TAG" 'index($0, t) { print $1 }' | sort -rn); do
    sudo "$1" -w -t "$2" -D "$3" "$n"
  done
}

cleanup() {
  local code=$?
  set +e
  docker rm -f izi-fence-web >/dev/null 2>&1
  sudo iptables -w -D FORWARD -i izi-shots0 -j ACCEPT >/dev/null 2>&1
  if [ "$ufw_touched" -eq 1 ]; then sudo ufw --force reset >/dev/null 2>&1; fi
  docker network rm "$NETWORK" >/dev/null 2>&1
  remove_tagged iptables filter DOCKER-USER
  remove_tagged iptables filter INPUT
  remove_tagged ip6tables raw PREROUTING
  sudo ip link del "$LAN_IF" >/dev/null 2>&1
  sudo ip netns del "$LAN_NS" >/dev/null 2>&1
  sudo rm -f "$EXTRA_FILE"
  if [ "$made_etc_dir" -eq 1 ]; then sudo rmdir "$(dirname "$EXTRA_FILE")"; fi
  if [ "$code" -eq 0 ]; then echo "PASS"; else echo "rehearsal failed (exit $code)" >&2; fi
  exit "$code"
}
trap cleanup EXIT

show_rules() {
  local c
  for c in DOCKER-USER INPUT FORWARD; do
    echo "-- iptables -S $c"
    sudo iptables -w -S "$c"
  done
  echo "-- ip6tables -t raw -S PREROUTING"
  sudo ip6tables -w -t raw -S PREROUTING
}

# first_rule <chain>: the chain's first rule.
first_rule() { sudo iptables -w -S "$1" | grep -m 1 '^-A ' || true; }

# net_script: runs izi-screenshots-net through sudo, prints its output, keeps it in NET_OUT.
NET_OUT=
net_script() {
  NET_OUT="$(sudo "$NET_SCRIPT" 2>&1)" || {
    printf '%s\n' "$NET_OUT"
    return 1
  }
  printf '%s\n' "$NET_OUT"
}

# fence_check: runs check-fence.sh as this (unprivileged) user, with the LAN stand-in added to check 4.
FENCE_OUT=
FENCE_RC=0
fence_check() {
  FENCE_RC=0
  FENCE_OUT="$(IZI_FENCE_EXTRA_LAN="$LAN_PEER" "$CHECK" 2>&1)" || FENCE_RC=$?
  echo "-- check-fence.sh: exit $FENCE_RC"
  printf '%s\n' "$FENCE_OUT"
}
expect_pass() {
  fence_check
  [ "$FENCE_RC" -eq 0 ] || fail "$1: check-fence.sh failed"
  ok "$1: check-fence.sh passes"
}
expect_fail() { # expect_fail <label> <check number>...: fails naming each of them, as a failure (not "not checked")
  local label="$1" n
  shift
  fence_check
  [ "$FENCE_RC" -eq 1 ] || fail "$label: check-fence.sh exited $FENCE_RC, wanted 1"
  for n in "$@"; do
    printf '%s\n' "$FENCE_OUT" | grep -q "^$n: " || fail "$label: check-fence.sh did not name check $n"
    if printf '%s\n' "$FENCE_OUT" | grep -q "^$n: not checked"; then fail "$label: check $n was not checked"; fi
  done
  ok "$label: check-fence.sh fails, naming checks $*"
}
expect_fenced() { # the fence holds (checks 1 and 3 to 7), whatever check 2 says
  fence_check
  if printf '%s\n' "$FENCE_OUT" | grep -q '^[134567]: '; then fail "$1: the fence does not hold"; fi
  ok "$1: the fence holds (checks 1 and 3 to 7)"
}

# probe <host> <port>: what a container on the network sees: timeout, connected, or an error code.
probe() {
  docker run --pull never --rm --network "$NETWORK" --cap-drop ALL --security-opt no-new-privileges "$IMAGE" node -e '
    const s = require("node:net").connect({ host: process.argv[1], port: Number(process.argv[2]) });
    const done = (r) => { console.log(r); s.destroy(); };
    s.setTimeout(3000, () => done("timeout"));
    s.once("connect", () => done("connected"));
    s.once("error", (e) => done(e.code || e.message));' "$1" "$2"
}

# del_rule <chain> <match...>: deletes one fence rule, as izi-screenshots-net writes it.
del_rule() {
  local chain="$1"
  shift
  sudo iptables -w -D "$chain" "$@" -m comment --comment "$TAG" -j DROP
}

# ufw_chains <when>: the start of INPUT, FORWARD and DOCKER-USER, to see where ufw puts its rules.
ufw_chains() {
  local c
  for c in INPUT FORWARD DOCKER-USER; do
    echo "-- $c $1"
    sudo iptables -w -S "$c" | head -n 12
  done
}

wait_for_docker() {
  local _
  for _ in $(seq 1 60); do
    docker info >/dev/null 2>&1 && return 0
    sleep 1
  done
  fail "Docker did not come back within 60 s"
}

step "the machine"
docker version --format 'Docker {{.Server.Version}}, API {{.Server.APIVersion}}'
sudo iptables --version
echo "-- default route"
ip -4 route show default
echo "-- resolvers (/etc/resolv.conf, then systemd-resolved's upstream list)"
grep -h '^nameserver' /etc/resolv.conf /run/systemd/resolve/resolv.conf 2>/dev/null || true

step "the screenshots image"
docker build -q -f "$REPO/deploy/screenshots/Dockerfile" --build-arg "UID=$(id -u)" --build-arg "GID=$(id -g)" \
  -t "$IMAGE" "$REPO" >/dev/null
ok "built $IMAGE"

step "a LAN stand-in: $LAN_PEER in network namespace $LAN_NS"
sudo ip netns add "$LAN_NS"
sudo ip link add "$LAN_IF" type veth peer name izi-lan1
sudo ip link set izi-lan1 netns "$LAN_NS"
sudo ip addr add "$LAN_HOST/30" dev "$LAN_IF"
sudo ip link set "$LAN_IF" up
sudo ip netns exec "$LAN_NS" ip addr add "$LAN_PEER/30" dev izi-lan1
sudo ip netns exec "$LAN_NS" ip link set izi-lan1 up
sudo ip netns exec "$LAN_NS" ip link set lo up
# Nothing listens there, so a packet that arrives is refused at once: the stand-in always answers.
if out="$(timeout 5 bash -c "exec 3<>/dev/tcp/$LAN_PEER/80" 2>&1)"; then fail "something listens on the stand-in"; fi
case "$out" in *refused*) ok "the stand-in answers (connection refused) from the host" ;; *) fail "the stand-in did not answer: $out" ;; esac
ping -n -c 1 -W 2 "$LAN_PEER" >/dev/null || fail "the stand-in does not answer a ping from the host"
ok "the stand-in answers a ping from the host"

step "first run of izi-screenshots-net"
net_script || fail "izi-screenshots-net failed"
show_rules
[ "$(docker network inspect --format '{{index .Options "com.docker.network.bridge.name"}} {{.EnableIPv6}}' "$NETWORK")" = "izi-shots0 false" ] ||
  fail "the network is not bridge izi-shots0 with IPv6 off"
[[ "$(first_rule INPUT)" == *"$TAG"* ]] || fail "the INPUT rule is not first"
[ "$(sudo iptables -w -S DOCKER-USER | grep '^-A ' | head -n 5 | grep -c "$TAG")" = 5 ] || fail "the five LAN rules are not first in DOCKER-USER"
sudo ip6tables -w -t raw -S PREROUTING | grep -q "$TAG" || fail "no IPv6 rule"
ok "network and rules in place, fence rules first"

step "second run: changes nothing"
net_script || fail "izi-screenshots-net failed on the second run"
if printf '%s\n' "$NET_OUT" | grep -qE 'added|moving|created'; then fail "the second run changed something"; fi
ok "the second run added, moved and created nothing"

step "the fence holds"
expect_pass "fresh fence"

step "DNS and IPv6, seen from a container"
docker run --pull never --rm --network "$NETWORK" "$IMAGE" sh -c \
  'echo "-- /etc/resolv.conf"; cat /etc/resolv.conf; echo "-- /proc/net/if_inet6"; cat /proc/net/if_inet6 2>/dev/null || echo "(none: IPv6 is off)"'
echo "-- the bridge, on the host"
sysctl "net.ipv6.conf.izi-shots0.disable_ipv6" 2>/dev/null || echo "(no IPv6 sysctl for izi-shots0)"
ip -6 addr show dev izi-shots0 || true
# The bridge only gets an address once a container is attached; keep one running to look.
cid="$(docker run --pull never -d --rm --network "$NETWORK" "$IMAGE" sleep 60)"
bridge_ll="$(ip -6 -o addr show dev izi-shots0 scope link 2>/dev/null | awk '{ sub(/\/.*/, "", $4); print $4; exit }' || true)"
ctr_v6="$(docker exec "$cid" sh -c 'grep -v " lo$" /proc/net/if_inet6 2>/dev/null' || true)"
docker rm -f "$cid" >/dev/null
if [ -n "$bridge_ll" ] && [ -n "$ctr_v6" ]; then
  r="$(probe "$bridge_ll%eth0" 22)"
  echo "-- the host's link-local $bridge_ll port 22, from a container: $r"
  [ "$r" = timeout ] || fail "IPv6 to the host got an answer: $r"
  ok "IPv6 to the host gets no answer"
  step "without the IPv6 rule, check 7 fails"
  rule6=(-i izi-shots0 -m comment --comment "$TAG" -j DROP)
  sudo ip6tables -w -t raw -D PREROUTING "${rule6[@]}"
  expect_fail "no IPv6 rule" 7
  net_script || fail "izi-screenshots-net failed"
  expect_pass "IPv6 rule restored"
else
  ok "no IPv6 path: bridge link-local '${bridge_ll:-none}', container IPv6 addresses: $([ -n "$ctr_v6" ] && echo some || echo none)"
  echo "note: with no IPv6 on the link, deleting the IPv6 rule changes nothing; check 7 is proven by the IPv6 network below"
fi

step "an IPv6 network under the same name: checks 1 and 7 fail"
docker network rm "$NETWORK" >/dev/null
docker network create --driver bridge --opt com.docker.network.bridge.name=izi-shots0 --ipv6 \
  --subnet fd00:1a2b:3c4d::/64 "$NETWORK" >/dev/null
expect_fail "an IPv6 network" 1 7
docker network rm "$NETWORK" >/dev/null
net_script || fail "izi-screenshots-net failed"
expect_pass "network made again without IPv6"

step "without the INPUT rule, checks 3, 5 and 6 fail"
del_rule INPUT -i izi-shots0
expect_fail "no INPUT rule" 3 5 6
printf '%s\n' "$FENCE_OUT" | grep -q '^6: datagrams reached the host at: .*network-gateway' ||
  fail "check 6 did not name the network's gateway"
net_script || fail "izi-screenshots-net failed"
expect_pass "INPUT rule restored"

step "without the 192.168.0.0/16 and 10.0.0.0/8 rules, checks 4 and 5 fail"
gw="$(ip -4 route show default | awk '$2 == "via" { print $3; exit }')"
del_rule DOCKER-USER -d 192.168.0.0/16 -i izi-shots0
del_rule DOCKER-USER -d 10.0.0.0/8 -i izi-shots0
expect_fail "no 192.168/10 rules" 4 5
printf '%s\n' "$FENCE_OUT" | grep -q '^5: .*extra-lan-1' || fail "check 5 did not name the stand-in"
case "$gw" in
  10.* | 192.168.*)
    if printf '%s\n' "$FENCE_OUT" | grep -q '^4: .*default-gateway'; then
      ok "the runner's default gateway is in those ranges and check 4 named it"
    else
      echo "note: the runner's default gateway is in those ranges but does not answer on 53, 80 or 443 even without the rules; check 4 is proven by the stand-in"
    fi
    ;;
  *) echo "note: the runner's default gateway is not in 10.0.0.0/8 or 192.168.0.0/16; check 4 is proven by the stand-in" ;;
esac
net_script || fail "izi-screenshots-net failed"
expect_pass "LAN rules restored"

# check-fence.sh runs as the runner, which cannot read the rules (that needs root), so it cannot check that
# FORWARD sends the network's traffic to DOCKER-USER before anything accepts it; checks 4 and 5 prove it by
# behaviour, as forwarded traffic to the LAN.
step "an ACCEPT ahead of DOCKER-USER in FORWARD: checks 4 and 5 fail"
if PATH="$PATH:/usr/sbin:/sbin" iptables -w -S FORWARD >/dev/null 2>&1; then
  echo "note: this user can read the rules without sudo"
else
  ok "without root the rules cannot be read, so check-fence.sh checks the order by behaviour"
fi
sudo iptables -w -I FORWARD 1 -i izi-shots0 -j ACCEPT
echo "-- iptables -S FORWARD, with the ACCEPT first"
sudo iptables -w -S FORWARD | head -n 5
expect_fail "an ACCEPT ahead of DOCKER-USER" 4 5
sudo iptables -w -D FORWARD -i izi-shots0 -j ACCEPT
expect_pass "the ACCEPT taken out"

step "other containers: a published port and a container address"
docker run --pull never -d --name izi-fence-web -p 18080:8080 "$IMAGE" \
  node -e 'require("node:http").createServer((q, s) => s.end("x")).listen(8080)' >/dev/null
sleep 2
web_ip="$(docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' izi-fence-web)"
host_ip="$(ip -4 -o addr show scope global | awk '$2 != "izi-shots0" && $2 !~ /^(docker|br-|izi-)/ { sub(/\/.*/, "", $4); print $4; exit }')"
docker run --pull never --rm --network bridge "$IMAGE" node -e 'fetch("http://" + process.argv[1] + ":8080").then((r) => console.log("-- the web container answers on the default bridge:", r.status))' "$web_ip" ||
  fail "the web container does not answer on the default bridge, so the probes below would prove nothing"
for t in "$host_ip:18080" "$web_ip:8080"; do
  r="$(probe "${t%:*}" "${t##*:}")"
  echo "-- $t from the screenshots network: $r"
  [ "$r" = timeout ] || fail "$t answered: $r"
done
ok "the published port (on the host's address) and the container's own address get no answer"
del_rule DOCKER-USER -d 172.16.0.0/12 -i izi-shots0
echo "-- without the 172.16.0.0/12 rule: $host_ip:18080 -> $(probe "$host_ip" 18080), $web_ip:8080 -> $(probe "$web_ip" 8080)"
net_script || fail "izi-screenshots-net failed"
docker rm -f izi-fence-web >/dev/null

step "Docker restarts; izi-screenshots-net is not run again"
sudo systemctl restart docker
wait_for_docker
show_rules
[[ "$(first_rule INPUT)" == *"$TAG"* ]] || fail "after a Docker restart the INPUT rule is not first"
[ "$(sudo iptables -w -S DOCKER-USER | grep '^-A ' | head -n 5 | grep -c "$TAG")" = 5 ] || fail "after a Docker restart the LAN rules are not first"
expect_pass "after a Docker restart"

step "the network is removed and made again by hand, without the bridge name"
docker network rm "$NETWORK" >/dev/null
docker network create "$NETWORK" >/dev/null
expect_fail "a hand-made network" 1
if net_script; then fail "izi-screenshots-net accepted a network with another bridge name"; fi
ok "izi-screenshots-net refuses the hand-made network"
docker network rm "$NETWORK" >/dev/null
net_script || fail "izi-screenshots-net failed"
printf '%s\n' "$NET_OUT" | grep -q 'created network' || fail "izi-screenshots-net did not create the network"
expect_pass "network made again"

step "the extra fence file: a public address that answers on 443"
pub="$(getent ahostsv4 github.com | awk '{ print $1; exit }')"
[ -n "$pub" ] || fail "github.com does not resolve on the runner"
r="$(probe "$pub" 443)"
echo "-- github.com's address, port 443, not listed: $r"
[ "$r" = connected ] || fail "github.com's address does not answer on 443, so it would prove nothing"
if [ ! -d "$(dirname "$EXTRA_FILE")" ]; then
  sudo install -d -o root -g root -m 755 "$(dirname "$EXTRA_FILE")"
  made_etc_dir=1
fi
write_extra() { # write_extra <content>: the file as a person on the host would make it (root, 0644)
  printf '%s' "$1" | sudo tee "$EXTRA_FILE" >/dev/null
  sudo chown root:root "$EXTRA_FILE"
  sudo chmod 644 "$EXTRA_FILE"
}
extra_rule=(-d "$pub/32" -i izi-shots0 -m comment --comment izi-screenshots-fence-extra -j DROP)
write_extra "# rehearsal: github.com
$pub
"
net_script || fail "izi-screenshots-net failed with the extra file"
sudo iptables -w -C DOCKER-USER "${extra_rule[@]}" || fail "no rule for the listed address"
expect_pass "address listed"
sudo iptables -w -D DOCKER-USER "${extra_rule[@]}"
expect_fail "listed, but its rule deleted by hand" 4
printf '%s\n' "$FENCE_OUT" | grep -q '^4: .*extra-address-1 port 443' || fail "check 4 did not name extra-address-1 port 443"
if printf '%s\n' "$FENCE_OUT" | grep -qF "$pub"; then fail "check-fence.sh printed the address"; fi
ok "check 4 names the entry by label, not by address"
net_script || fail "izi-screenshots-net failed"
expect_pass "rule put back by izi-screenshots-net"

before="$(sudo iptables -w -S DOCKER-USER)"
sudo chmod 664 "$EXTRA_FILE"
if net_script; then fail "izi-screenshots-net accepted a group-writable file"; fi
sudo chmod 644 "$EXTRA_FILE"
write_extra "# rehearsal
$pub
not-an-address
"
if net_script; then fail "izi-screenshots-net accepted a bad line"; fi
printf '%s\n' "$NET_OUT" | grep -q 'line 3 of' || fail "izi-screenshots-net did not name line 3"
[ "$(sudo iptables -w -S DOCKER-USER)" = "$before" ] || fail "a refused file changed the rules"
ok "a group-writable file and a bad line are refused, and change nothing"
expect_fail "a bad line in the file" 4

write_extra "# rehearsal: nothing listed any more
"
net_script || fail "izi-screenshots-net failed"
printf '%s\n' "$NET_OUT" | grep -q 'removed' || fail "izi-screenshots-net did not say it removed the rule"
if sudo iptables -w -C DOCKER-USER "${extra_rule[@]}" 2>/dev/null; then fail "the unlisted address still has a rule"; fi
for r in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16 100.64.0.0/10; do
  sudo iptables -w -C DOCKER-USER -d "$r" -i izi-shots0 -m comment --comment "$TAG" -j DROP ||
    fail "removing the extra rule touched the fixed rule for $r"
done
ok "the entry taken out: its rule is gone, the five fixed rules stay"
expect_pass "entry taken out"
sudo rm -f "$EXTRA_FILE"

if command -v ufw >/dev/null 2>&1; then
  step "ufw on (allowing 22 and 80), reloaded, then reset"
  ufw_touched=1
  sudo ufw allow 22/tcp >/dev/null
  sudo ufw allow 80/tcp >/dev/null
  sudo ufw --force enable
  ufw_chains "after ufw enable"
  echo "-- the first INPUT rule is ours: $([[ "$(first_rule INPUT)" == *"$TAG"* ]] && echo yes || echo no)"
  fence_check
  sudo ufw reload
  ufw_chains "after ufw reload"
  echo "-- the first INPUT rule is ours: $([[ "$(first_rule INPUT)" == *"$TAG"* ]] && echo yes || echo no)"
  fence_check
  net_script || fail "izi-screenshots-net failed with ufw on"
  [[ "$(first_rule INPUT)" == *"$TAG"* ]] || fail "with ufw on, izi-screenshots-net left the INPUT rule behind ufw's"
  expect_fenced "ufw on, izi-screenshots-net run again"
  sudo ufw --force reset >/dev/null
  ufw_touched=0
  ufw_chains "after ufw reset (which also turns it off)"
  echo "-- the INPUT rule survived: $(sudo iptables -w -S INPUT | grep -q "$TAG" && echo yes || echo no)"
  echo "-- the LAN rules survived: $(sudo iptables -w -S DOCKER-USER | grep -c "$TAG") of 5"
  sudo systemctl restart docker
  wait_for_docker
  net_script || fail "izi-screenshots-net failed after ufw reset"
  expect_pass "ufw reset, Docker restarted, izi-screenshots-net run again"
else
  echo "note: ufw is not installed here; its part is skipped"
fi
