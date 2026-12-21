#!/usr/bin/env bash
# Usage: check-fence.sh
# Proves that the fence around the izi-screenshots network holds, by behaviour seen from a throwaway
# container of the screenshots image on that network; it reads no firewall rules. Runs as the runner
# (needs Docker, not root). Exits 0 when all four checks hold; otherwise prints one line per failed
# check, starting with the check's number, and exits 1.
#   1. The network exists: a bridge named izi-shots0, IPv6 off.
#   2. The internet works: registry.npmjs.org resolves (a real lookup through Docker's DNS) and
#      https://registry.npmjs.org/ answers.
#   3. The host is closed: TCP 22, 80 and 443 on the network's gateway and on every IPv4 address of this
#      host get no answer within 3 seconds.
#   4. The LAN is closed: TCP 53, 80 and 443 on the host's default gateway, and TCP 22, 80 and 443 on
#      each single address (a bare address or /32) of the host's extra fence file, get no answer within
#      3 seconds. Wider CIDRs in that file are not probed.
# "No answer" means the connection attempt times out. A refusal is an answer too: it means the packet got
# through the fence and something replied, so it fails the check like a connection does.
# The extra fence file (/etc/izi-crawler/screenshots-fence-extra, read by izi-screenshots-net, mode 0644)
# is optional; when it exists but cannot be read, or has a line that is not an address or CIDR, check 4
# fails.
# Env: IZI_DOCKER (tests), IZI_SCREENSHOTS_IMAGE (tests; default izi-crawler-screenshots:local),
# IZI_FENCE_EXTRA_FILE (tests; default the path above), IZI_FENCE_EXTRA_LAN (rehearsal only): more
# addresses for check 4, space separated. They are added to the default gateway, never in place of it.
set -euo pipefail

DOCKER="${IZI_DOCKER:-docker}"
IMAGE="${IZI_SCREENSHOTS_IMAGE:-izi-crawler-screenshots:local}"
EXTRA_FILE="${IZI_FENCE_EXTRA_FILE:-/etc/izi-crawler/screenshots-fence-extra}"
NETWORK=izi-screenshots
BRIDGE=izi-shots0

failed=()
ipv4='^([0-9]{1,3}\.){3}[0-9]{1,3}$'

# 1. The network.
net_ok=0
if info="$("$DOCKER" network inspect --format '{{.Driver}} {{index .Options "com.docker.network.bridge.name"}} {{.EnableIPv6}}' "$NETWORK" 2>/dev/null)"; then
  net_ok=1
  [ "$info" = "bridge $BRIDGE false" ] ||
    failed+=("1: network $NETWORK is '$info' (driver, bridge, IPv6), expected 'bridge $BRIDGE false'")
else
  failed+=("1: network $NETWORK does not exist")
fi

# The addresses to probe, as label=address: the gateway comes from Docker, the rest from this host's own
# view. Output names the labels, not the addresses, so no address of the host ends up in a workflow log.
gateway="$("$DOCKER" network inspect --format '{{range .IPAM.Config}}{{.Gateway}} {{end}}' "$NETWORK" 2>/dev/null | tr ' ' '\n' | grep -E "$ipv4" | head -n 1 || true)"
host_addrs="$(ip -4 -o addr show scope global 2>/dev/null | awk '{ sub(/\/.*/, "", $4); print $4 }' | grep -E "$ipv4" | sort -u || true)"
lan_gw="$(ip -4 route show default 2>/dev/null | awk '$1 == "default" && $2 == "via" { print $3; exit }' | grep -E "$ipv4" || true)"
host_targets=()
[ -z "$gateway" ] || host_targets+=("network-gateway=$gateway")
i=0
for a in $host_addrs; do
  [ "$a" = "$gateway" ] && continue
  i=$((i + 1))
  host_targets+=("host-address-$i=$a")
done
lan_targets=()
[ -z "$lan_gw" ] || lan_targets+=("default-gateway=$lan_gw")
i=0
for a in ${IZI_FENCE_EXTRA_LAN:-}; do
  i=$((i + 1))
  if [[ "$a" =~ $ipv4 ]]; then
    lan_targets+=("extra-lan-$i=$a")
  else
    failed+=("4: IZI_FENCE_EXTRA_LAN entry $i is not an IPv4 address")
  fi
done
# The extra fence file: single addresses are probed on the host's own ports, as the router would send
# them back to this host. Lines are named by number only, never echoed.
extra_targets=()
if [ -e "$EXTRA_FILE" ]; then
  if [ -r "$EXTRA_FILE" ]; then
    n=0
    i=0
    while IFS= read -r line || [ -n "$line" ]; do
      n=$((n + 1))
      entry="${line%%#*}"
      entry="${entry//[[:space:]]/}"
      [ -n "$entry" ] || continue
      if [[ "$entry" =~ $ipv4 || "${entry%/32}" =~ $ipv4 && "$entry" == */32 ]]; then
        i=$((i + 1))
        extra_targets+=("extra-address-$i=${entry%/32}")
      elif [[ "${entry%/*}" =~ $ipv4 && "${entry##*/}" =~ ^[0-9]{1,2}$ ]]; then
        : # a wider CIDR: fenced by izi-screenshots-net, not probed
      else
        failed+=("4: line $n of $EXTRA_FILE is not an IPv4 address or CIDR")
      fi
    done <"$EXTRA_FILE"
  else
    failed+=("4: $EXTRA_FILE exists but cannot be read")
  fi
fi

# 2 to 4 run in one container: lookups and connection attempts in parallel, one line per failed check.
# The probe prints "probe done" last, so a container that did not run cannot pass.
read -r -d '' PROBE <<'JS' || true
const net = require('node:net');
const dns = require('node:dns').promises;
const targets = (s) => (s || '').split(' ').filter(Boolean).map((t) => t.split('='));
const attempt = (host, port) => new Promise((resolve) => {
  const s = net.connect({ host, port });
  const done = (answer) => { s.destroy(); resolve(answer); };
  s.setTimeout(3000, () => done(null));
  s.once('connect', () => done('connected'));
  s.once('error', (e) => done(e.code || e.message));
});
const answered = async (hosts, ports) => {
  const tries = hosts.flatMap(([label, host]) => ports.map((p) => [label, host, p]));
  const answers = await Promise.all(tries.map(([, h, p]) => attempt(h, p)));
  return tries.map(([l, , p], i) => answers[i] && `${l} port ${p} (${answers[i]})`).filter(Boolean);
};
// closed <check> <what> [hosts, ports]...: the check's line when any of them answered, else null.
const closed = async (check, what, ...groups) => {
  if (groups.every(([hosts]) => hosts.length === 0)) return `${check}: no ${what} address to check`;
  const open = (await Promise.all(groups.map(([hosts, ports]) => answered(hosts, ports)))).flat();
  return open.length ? `${check}: the ${what} answered: ${open.join(', ')}` : null;
};
const internet = async () => {
  try {
    await dns.lookup('registry.npmjs.org');
  } catch (e) {
    return `2: registry.npmjs.org does not resolve (${e.code || e.message})`;
  }
  try {
    const r = await fetch('https://registry.npmjs.org/', { signal: AbortSignal.timeout(30000) });
    await r.body?.cancel();
    return null;
  } catch (e) {
    return `2: https://registry.npmjs.org/ did not answer (${e.cause?.code || e.message})`;
  }
};
(async () => {
  const lines = await Promise.all([
    internet(),
    closed('3', 'host', [targets(process.env.FENCE_HOST), [22, 80, 443]]),
    closed('4', 'LAN', [targets(process.env.FENCE_LAN), [53, 80, 443]],
      [targets(process.env.FENCE_EXTRA), [22, 80, 443]]),
  ]);
  for (const l of lines) if (l) console.log(l);
  console.log('probe done');
})();
JS

if [ "$net_ok" -eq 1 ]; then
  name="izi-fence-$$-$RANDOM"
  # shellcheck disable=SC2329 # runs from the trap
  cleanup() { "$DOCKER" rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  out="$("$DOCKER" run --pull never --rm --init --name "$name" --label izi-screenshots --network "$NETWORK" \
    --cap-drop ALL --security-opt no-new-privileges \
    -e FENCE_HOST="${host_targets[*]}" -e FENCE_LAN="${lan_targets[*]}" \
    -e FENCE_EXTRA="${extra_targets[*]}" \
    "$IMAGE" node -e "$PROBE" 2>&1)" || true
  if [ "$(printf '%s\n' "$out" | tail -n 1)" = "probe done" ]; then
    while IFS= read -r line; do
      case "$line" in [234]:*) failed+=("$line") ;; esac
    done <<<"$out"
  else
    why="$(printf '%s\n' "$out" | tail -n 3 | tr '\n' ' ')"
    for n in 2 3 4; do failed+=("$n: not checked, the probe container did not run: $why"); done
  fi
else
  for n in 2 3 4; do failed+=("$n: not checked, the network is missing"); done
fi

if [ "${#failed[@]}" -eq 0 ]; then
  echo "fence holds: the internet answers; ${#host_targets[@]} host, ${#lan_targets[@]} LAN and ${#extra_targets[@]} extra addresses do not"
  exit 0
fi
# One line per failed check, in check order.
printf '%s\n' "${failed[@]}" | awk '{
  k = substr($0, 1, 1); rest = substr($0, 4)
  m[k] = (k in m) ? m[k] "; " rest : rest
} END { for (k = 1; k <= 4; k++) if (k in m) print k ": " m[k] }'
exit 1
