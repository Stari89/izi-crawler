#!/usr/bin/env bash
# Tests deploy/host/izi-screenshots-net with a stub docker and a stub iptables/ip6tables that keeps its
# chains in files (-S, -C, -I, -D), so rule order can be checked. Works in Git Bash and on Linux; never
# touches a real firewall or Docker.
# shellcheck disable=SC2015 # `cond && ok || fail`: ok never fails
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../izi-screenshots-net"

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

# The stub firewall: one file per table and chain ($STUB_FW/<table>.<chain>) holding "-A <chain> <args>"
# lines in order. Every call is logged to $STUB_LOG as "<name> <args>". STUB_FAIL_INSERT=1 makes -I fail.
cat >"$T/fw" <<'STUB_EOF'
#!/usr/bin/env bash
name="$(basename "$0")"
printf '%s %s\n' "$name" "$*" >>"$STUB_LOG"
table=filter
args=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    -w) shift ;;
    -t) table="$2"; shift 2 ;;
    *) args+=("$1"); shift ;;
  esac
done
op="${args[0]}"
chain="${args[1]}"
f="$STUB_FW/$name.$table.$chain"
[ -f "$f" ] || { echo "$name: No chain/target/match by that name." >&2; exit 1; }
rest=("${args[@]:2}")
case "$op" in
  -S)
    echo "-N $chain"
    cat "$f"
    ;;
  -C)
    grep -qxF -- "-A $chain ${rest[*]}" "$f"
    ;;
  -I)
    [ "${STUB_FAIL_INSERT:-}" = 1 ] && { echo "$name: insert failed" >&2; exit 1; }
    pos=1
    if [[ "${rest[0]}" =~ ^[0-9]+$ ]]; then pos="${rest[0]}"; rest=("${rest[@]:1}"); fi
    { head -n $((pos - 1)) "$f"; echo "-A $chain ${rest[*]}"; tail -n +"$pos" "$f"; } >"$f.new"
    mv "$f.new" "$f"
    ;;
  -D)
    line="-A $chain ${rest[*]}"
    n="$(grep -nxF -- "$line" "$f" | head -n 1 | cut -d: -f1)"
    [ -n "$n" ] || { echo "$name: Bad rule (does a matching rule exist in that chain?)." >&2; exit 1; }
    sed -i "${n}d" "$f"
    ;;
  *) echo "stub: unsupported $op" >&2; exit 1 ;;
esac
STUB_EOF
chmod +x "$T/fw"
cp "$T/fw" "$T/iptables"
cp "$T/fw" "$T/ip6tables"

# The stub docker: `network inspect` prints $STUB_NET (driver, bridge name, IPv6) if it exists, else fails;
# `network create` writes it from its arguments.
cat >"$T/docker" <<'STUB_EOF'
#!/usr/bin/env bash
printf 'docker %s\n' "$*" >>"$STUB_LOG"
if [ "$1 $2" = "network inspect" ]; then
  [ -f "$STUB_NET" ] || { echo "Error: network not found" >&2; exit 1; }
  cat "$STUB_NET"
  exit 0
fi
if [ "$1 $2" = "network create" ]; then
  bridge=none ipv6=true driver=none
  shift 2
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --driver) driver="$2"; shift 2 ;;
      --opt) case "$2" in com.docker.network.bridge.name=*) bridge="${2#*=}" ;; esac; shift 2 ;;
      --ipv6=false) ipv6=false; shift ;;
      *) shift ;;
    esac
  done
  echo "$driver $bridge $ipv6" >"$STUB_NET"
  echo "0123abcd"
  exit 0
fi
echo "stub docker: unsupported $*" >&2
exit 1
STUB_EOF
chmod +x "$T/docker"

export IZI_IPTABLES="$T/iptables" IZI_IP6TABLES="$T/ip6tables" IZI_DOCKER="$T/docker" IZI_SKIP_ROOT_CHECK=1
export STUB_FW="$T/fw-state" STUB_LOG="$T/log" STUB_NET="$T/net"

TAG=izi-screenshots-fence
LAN_RULES=(
  "-A DOCKER-USER -d 10.0.0.0/8 -i izi-shots0 -m comment --comment $TAG -j DROP"
  "-A DOCKER-USER -d 172.16.0.0/12 -i izi-shots0 -m comment --comment $TAG -j DROP"
  "-A DOCKER-USER -d 192.168.0.0/16 -i izi-shots0 -m comment --comment $TAG -j DROP"
  "-A DOCKER-USER -d 169.254.0.0/16 -i izi-shots0 -m comment --comment $TAG -j DROP"
  "-A DOCKER-USER -d 100.64.0.0/10 -i izi-shots0 -m comment --comment $TAG -j DROP"
)
INPUT_RULE="-A INPUT -i izi-shots0 -m comment --comment $TAG -j DROP"
V6_RULE="-A PREROUTING -i izi-shots0 -m comment --comment $TAG -j DROP"

# A host as Docker and ufw leave it: Docker's DOCKER-USER (with the RETURN older Dockers append), ufw's
# jumps in INPUT, an empty raw PREROUTING for IPv6.
fresh() {
  rm -rf "$STUB_FW" "$STUB_LOG" "$STUB_NET"
  mkdir -p "$STUB_FW"
  echo "-A DOCKER-USER -j RETURN" >"$STUB_FW/iptables.filter.DOCKER-USER"
  printf '%s\n' "-A INPUT -j ufw-before-logging-input" "-A INPUT -j ufw-before-input" >"$STUB_FW/iptables.filter.INPUT"
  : >"$STUB_FW/ip6tables.raw.PREROUTING"
  : >"$STUB_LOG"
}
run() { "$SCRIPT" "$@" >"$T/out" 2>"$T/err"; }
inserts() { grep -c -- ' -I ' "$STUB_LOG" || true; }
creates() { grep -c '^docker network create' "$STUB_LOG" || true; }
count() { grep -cxF -- "$2" "$STUB_FW/$1" || true; } # count <file> <line>
first_rules() { head -n "$2" "$STUB_FW/$1"; }      # first_rules <file> <n>

check_fenced() { # check_fenced <label>: every rule present once, the fence rules first in their chains
  local r all=1
  for r in "${LAN_RULES[@]}"; do [ "$(count iptables.filter.DOCKER-USER "$r")" = 1 ] || all=0; done
  [ "$all" = 1 ] && ok "$1: the five LAN rules, once each" || fail "$1: LAN rules wrong: $(cat "$STUB_FW/iptables.filter.DOCKER-USER")"
  [ "$(first_rules iptables.filter.DOCKER-USER 5 | grep -c "$TAG")" = 5 ] && ok "$1: the LAN rules come first in DOCKER-USER" \
    || fail "$1: DOCKER-USER order: $(cat "$STUB_FW/iptables.filter.DOCKER-USER")"
  [ "$(count iptables.filter.INPUT "$INPUT_RULE")" = 1 ] && [ "$(first_rules iptables.filter.INPUT 1)" = "$INPUT_RULE" ] \
    && ok "$1: the INPUT rule, once, first" || fail "$1: INPUT: $(cat "$STUB_FW/iptables.filter.INPUT")"
  [ "$(count ip6tables.raw.PREROUTING "$V6_RULE")" = 1 ] && ok "$1: the IPv6 rule, once" \
    || fail "$1: IPv6: $(cat "$STUB_FW/ip6tables.raw.PREROUTING")"
}

# 1. first run: creates the network once, inserts the rules
fresh
run
rc=$?
[ "$rc" -eq 0 ] && ok "first run: exit 0" || fail "first run: exit $rc: $(cat "$T/err")"
[ "$(creates)" = 1 ] && ok "first run: the network is created once" || fail "first run: $(creates) creates"
grep -q -- '--driver bridge' "$STUB_LOG" && grep -q -- '--opt com.docker.network.bridge.name=izi-shots0' "$STUB_LOG" \
  && grep -q -- '--ipv6=false' "$STUB_LOG" && grep -q 'network create.* izi-screenshots$' "$STUB_LOG" \
  && ok "first run: bridge izi-shots0, IPv6 off, named izi-screenshots" || fail "first run: create args: $(grep 'network create' "$STUB_LOG")"
[ "$(inserts)" = 7 ] && ok "first run: seven inserts (five LAN, INPUT, IPv6)" || fail "first run: $(inserts) inserts"
check_fenced "first run"
[ "$(tail -n 1 "$STUB_FW/iptables.filter.DOCKER-USER")" = "-A DOCKER-USER -j RETURN" ] && ok "first run: Docker's RETURN kept, last" \
  || fail "first run: RETURN moved or lost"
grep -q -- '-w' "$STUB_LOG" && ! grep -E '^ip6?tables ' "$STUB_LOG" | grep -qv -- ' -w ' \
  && ok "every iptables call waits for the lock (-w)" || fail "an iptables call without -w"
awk '/^ip6?tables .* -I /{ins=NR} /^docker network create/{cr=NR} END{exit !(ins && cr && ins < cr)}' "$STUB_LOG" \
  && ok "first run: the rules go in before the network is created" || fail "first run: network created before the rules"

# 2. second run: network and rules present, nothing inserted
: >"$STUB_LOG"
run
rc=$?
[ "$rc" -eq 0 ] && ok "second run: exit 0" || fail "second run: exit $rc: $(cat "$T/err")"
[ "$(inserts)" = 0 ] && ok "second run: inserts nothing" || fail "second run: $(inserts) inserts"
[ "$(creates)" = 0 ] && ok "second run: creates no network" || fail "second run: $(creates) creates"
! grep -q -- ' -D ' "$STUB_LOG" && ok "second run: deletes nothing" || fail "second run: deleted a rule"
check_fenced "second run"

# 3. something put ahead of the INPUT rule (ufw re-inserting its jumps): the rule moves back to the top,
#    without ever being absent, and only INPUT changes
cp "$STUB_FW/iptables.filter.DOCKER-USER" "$T/du-before"
sed -i '1i -A INPUT -j ufw-before-input' "$STUB_FW/iptables.filter.INPUT"
: >"$STUB_LOG"
run
rc=$?
[ "$rc" -eq 0 ] && ok "reorder: exit 0" || fail "reorder: exit $rc: $(cat "$T/err")"
check_fenced "reorder"
[ "$(grep -c 'ufw-before-input' "$STUB_FW/iptables.filter.INPUT")" = 2 ] && ok "reorder: ufw's rules kept" || fail "reorder: ufw's rules changed"
cmp -s "$T/du-before" "$STUB_FW/iptables.filter.DOCKER-USER" && ok "reorder: DOCKER-USER untouched" || fail "reorder: DOCKER-USER changed"
# the fence never opened: before each delete, a full copy of the rule (old or moving tag) is on top
awk '/^iptables .* -I INPUT /{i++} /^iptables .* -D INPUT /{if (i==0) bad=1} END{exit bad}' "$STUB_LOG" \
  && ok "reorder: a new copy goes in before the old one comes out" || fail "reorder: deleted before inserting"
grep -q 'moving' "$T/out" && ok "reorder: says it moved the rule" || fail "reorder: silent: $(cat "$T/out")"

# 4. a stale LAN rule below another rule in DOCKER-USER is moved up too
fresh
run
sed -i '1i -A DOCKER-USER -s 172.30.0.0/16 -j ACCEPT' "$STUB_FW/iptables.filter.DOCKER-USER"
run
rc=$?
[ "$rc" -eq 0 ] && ok "DOCKER-USER reorder: exit 0" || fail "DOCKER-USER reorder: exit $rc: $(cat "$T/err")"
check_fenced "DOCKER-USER reorder"

# 5. an insert fails: non-zero
fresh
STUB_FAIL_INSERT=1 run
rc=$?
[ "$rc" -ne 0 ] && ok "insert failure: exit non-zero" || fail "insert failure: exit 0"
[ "$(creates)" = 0 ] && ok "insert failure: no network created" || fail "insert failure: network created"

# 6. no DOCKER-USER chain: refuse, create nothing
fresh
rm "$STUB_FW/iptables.filter.DOCKER-USER"
run
rc=$?
[ "$rc" -ne 0 ] && ok "no DOCKER-USER: exit non-zero" || fail "no DOCKER-USER: exit 0"
grep -q 'DOCKER-USER' "$T/err" && ok "no DOCKER-USER: says so" || fail "no DOCKER-USER: message: $(cat "$T/err")"
[ "$(inserts)" = 0 ] && [ "$(creates)" = 0 ] && ok "no DOCKER-USER: nothing inserted or created" || fail "no DOCKER-USER: changed something"
[ ! -e "$STUB_FW/iptables.filter.DOCKER-USER" ] && ok "no DOCKER-USER: the chain is not created" || fail "no DOCKER-USER: chain created"

# 7. the network exists with another bridge name or IPv6 on: refuse (the fence would not cover it)
for net in "bridge br-0123abcd false" "bridge izi-shots0 true" "macvlan izi-shots0 false"; do
  fresh
  echo "$net" >"$STUB_NET"
  run
  rc=$?
  [ "$rc" -ne 0 ] && grep -q 'izi-screenshots' "$T/err" && [ "$(creates)" = 0 ] \
    && ok "existing network '$net': refused" || fail "existing network '$net': exit $rc, $(cat "$T/err")"
done

# 8. arguments refused
fresh
run extra
rc=$?
[ "$rc" -ne 0 ] && [ ! -s "$STUB_LOG" ] && ok "arguments: refused, nothing called" || fail "arguments: exit $rc"

# 9. non-root refused (only meaningful when the test is not root)
if [ "$(id -u)" -eq 0 ]; then
  echo "skip: non-root refusal (the test runs as root)"
else
  fresh
  IZI_SKIP_ROOT_CHECK='' run
  rc=$?
  [ "$rc" -ne 0 ] && grep -q 'must run as root' "$T/err" && [ ! -s "$STUB_LOG" ] \
    && ok "non-root: refused, nothing called" || fail "non-root: exit $rc, $(cat "$T/err")"
fi

if [ "$FAILS" -ne 0 ]; then
  echo "$FAILS failed"
  exit 1
fi
echo "all passed"
