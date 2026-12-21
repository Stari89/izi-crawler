#!/usr/bin/env bash
# Usage: check-fence.sh
# Proves that the fence around the izi-screenshots network holds, by behaviour seen from a throwaway
# container of the screenshots image on that network; it reads no firewall rules (the runner cannot: that
# needs root). Runs as the runner (needs Docker, not root). Exits 0 when all seven checks hold; otherwise
# prints one line per failed check, starting with the check's number, and exits 1.
#   1. The network exists: a bridge named izi-shots0, IPv6 off.
#   2. The internet works: registry.npmjs.org resolves (a real lookup through Docker's DNS) and
#      https://registry.npmjs.org/ answers.
#   3. The host is closed: TCP 22, 80 and 443 on the network's gateway and on every IPv4 address of this
#      host get no answer within 3 seconds.
#   4. The LAN is closed: TCP 53, 80 and 443 on the host's default gateway, and TCP 22, 80 and 443 on
#      each single address (a bare address or /32) of the host's extra fence file, get no answer within
#      3 seconds. Wider CIDRs in that file are not probed. These probes are forwarded traffic, so they
#      also prove that no rule in FORWARD lets the network's traffic through ahead of DOCKER-USER.
#   5. ICMP is closed: echo requests to every address of checks 3 and 4 get no reply within 2 seconds.
#      Control: the probe's echo request to its own address is answered (else ping is not working).
#   6. UDP to the host is closed: datagrams sent to a port on every address of check 3 never arrive. The
#      check starts a listener on the host for this (a container of the same image on the host's network,
#      no capabilities, a free port, for the few seconds of the check). Controls: the listener gets a
#      datagram it sends itself over the host's loopback, and the probe gets one it sends to itself; else
#      the check fails as not checked.
#   7. No IPv6: the probe has no global IPv6 address and no default IPv6 route, a connection to a global
#      IPv6 address gets no answer, and when it has a link-local address, no other node on the link answers
#      an echo request to all nodes (ff02::1).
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

# 2 to 7 run in one container: lookups, connection attempts, pings and datagrams in parallel, one line per
# failed check.
# The probe prints "probe done" last, so a container that did not run cannot pass.
read -r -d '' PROBE <<'JS' || true
const net = require('node:net');
const dns = require('node:dns').promises;
const dgram = require('node:dgram');
const fs = require('node:fs');
const os = require('node:os');
const { execFile } = require('node:child_process');
const own = (family) => (os.networkInterfaces().eth0 || []).filter((a) => a.family === family).map((a) => a.address);
// ping <args>: resolves to ping's exit code (0: a reply came) and its output; never rejects.
const ping = (args) => new Promise((resolve) => {
  execFile('ping', ['-n', ...args], { timeout: 10000 }, (e, out, err) =>
    resolve({ code: e ? (typeof e.code === 'number' ? e.code : -1) : 0, out: `${out}${err}` }));
});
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
const icmp = async () => {
  const [me] = own('IPv4');
  if (!me) return '5: not checked, the probe has no IPv4 address';
  const control = await ping(['-c', '1', '-W', '2', me]);
  if (control.code !== 0) return `5: not checked, ping does not work in the probe (exit ${control.code})`;
  const all = ['FENCE_HOST', 'FENCE_LAN', 'FENCE_EXTRA'].flatMap((k) => targets(process.env[k]));
  if (all.length === 0) return '5: no address to check';
  const replies = await Promise.all(all.map(([, host]) => ping(['-c', '2', '-i', '0.2', '-W', '2', host])));
  const answered = all.filter((_, i) => replies[i].code === 0).map(([label]) => label);
  return answered.length ? `5: echo requests got a reply from: ${answered.join(', ')}` : null;
};
// The probe only sends; the listener on the host says what arrived. The probe's own control: a datagram to itself.
const udp = async () => {
  const [me] = own('IPv4');
  const self = await new Promise((resolve) => {
    const s = dgram.createSocket('udp4');
    const done = (ok) => { clearTimeout(t); s.close(); resolve(ok); };
    const t = setTimeout(() => done(false), 2000);
    s.once('message', () => done(true));
    s.once('error', () => done(false));
    if (!me) return done(false);
    s.bind(0, me, () => s.send('self', s.address().port, me));
  });
  if (!self) return '6: not checked, the probe cannot receive a datagram it sends itself';
  const port = Number(process.env.FENCE_UDP_PORT);
  const hosts = targets(process.env.FENCE_HOST);
  if (!port || hosts.length === 0) return null; // check-fence.sh reports these
  // A datagram that cannot be sent proves nothing: say so rather than pass.
  const s = dgram.createSocket('udp4');
  const unsent = new Set();
  s.on('error', () => unsent.add('the socket'));
  for (let round = 0; round < 3; round++) {
    await Promise.all(hosts.map(([label, host]) => new Promise((r) => s.send(`fence ${label}`, port, host, (e) => {
      if (e) unsent.add(label);
      r();
    }))));
    await new Promise((r) => setTimeout(r, 200));
  }
  await new Promise((r) => setTimeout(r, 500));
  s.close();
  return unsent.size ? `6: not checked, could not send to ${[...unsent].join(', ')}` : null;
};
const ipv6 = async () => {
  let inet6;
  try {
    inet6 = fs.readFileSync('/proc/net/if_inet6', 'utf8');
  } catch {
    return null; // no IPv6 in this namespace at all
  }
  const problems = [];
  // address ifindex prefix scope flags name; scope 00 is global.
  const addrs = inet6.split('\n').map((l) => l.trim().split(/\s+/)).filter((f) => f.length >= 6);
  if (addrs.some((f) => f[5] !== 'lo' && f[3] === '00')) problems.push('the probe has a global IPv6 address');
  // dest prefix src prefix next-hop metric refs use flags name; a default route that is not a reject route on lo.
  let routes = '';
  try { routes = fs.readFileSync('/proc/net/ipv6_route', 'utf8'); } catch {}
  if (routes.split('\n').map((l) => l.trim().split(/\s+/)).some((f) => f.length >= 10 && /^0{32}$/.test(f[0]) &&
    f[1] === '00' && f[9] !== 'lo' && (parseInt(f[8], 16) & 0x200) === 0)) problems.push('the probe has a default IPv6 route');
  // The neighbours, when eth0 has IPv6: control first (the probe's own link-local address must answer),
  // then all nodes. In parallel with a connection to a global address.
  const neighbours = async () => {
    if (!addrs.some((f) => f[5] === 'eth0')) return null;
    // A new address is tentative (flag 0x40) until duplicate detection ends, about a second; nothing
    // reaches it until then. Wait for eth0's link-local address to settle, at most 4 seconds.
    const settled = () => fs.readFileSync('/proc/net/if_inet6', 'utf8').split('\n').map((l) => l.trim().split(/\s+/))
      .some((f) => f[5] === 'eth0' && f[3] === '20' && (parseInt(f[4], 16) & 0x40) === 0);
    for (let i = 0; i < 40 && !settled(); i++) await new Promise((r) => setTimeout(r, 100));
    const mine = own('IPv6').map((a) => a.toLowerCase());
    const local = mine.find((a) => a.startsWith('fe80:'));
    const control = local ? await ping(['-6', '-c', '1', '-W', '2', `${local}%eth0`]) : { code: -1 };
    if (control.code !== 0) return 'not checked, ping -6 does not work in the probe';
    // A user may ping a multicast address once a second at most.
    const r = await ping(['-6', '-c', '2', '-w', '3', 'ff02::1%eth0']);
    const others = [...r.out.matchAll(/from ([0-9a-f:]*[0-9a-f])(%\S+)?:/gi)].map((m) => m[1].toLowerCase()).filter((a) => !mine.includes(a));
    return others.length ? 'another node on the link answered an IPv6 echo request' : null;
  };
  const [global, near] = await Promise.all([attempt('2606:4700:4700::1111', 443), neighbours()]);
  if (global === 'connected' || global === 'ECONNREFUSED') problems.push(`a global IPv6 address answered (${global})`);
  if (near) problems.push(near);
  return problems.length ? `7: ${problems.join('; ')}` : null;
};
(async () => {
  const lines = await Promise.all([
    internet(),
    closed('3', 'host', [targets(process.env.FENCE_HOST), [22, 80, 443]]),
    closed('4', 'LAN', [targets(process.env.FENCE_LAN), [53, 80, 443]],
      [targets(process.env.FENCE_EXTRA), [22, 80, 443]]),
    icmp(),
    udp(),
    ipv6(),
  ]);
  for (const l of lines) if (l) console.log(l);
  console.log('probe done');
})();
JS

# The UDP listener of check 6, on the host's own network: it binds a free port on every address, sends
# itself "control" over loopback until it gets it, then prints "ready <port>". On SIGTERM it prints one
# "got <label>" line per probe datagram that arrived, then "listener done".
read -r -d '' LISTENER <<'JS' || true
const dgram = require('node:dgram');
const s = dgram.createSocket('udp4');
const got = new Set();
let ready = false;
s.on('message', (m, from) => {
  const text = String(m);
  if (text === 'control' && from.address === '127.0.0.1') {
    if (!ready) console.log(`ready ${s.address().port}`);
    ready = true;
  } else if (/^fence [a-z0-9-]+$/.test(text)) {
    got.add(text.slice(6));
  }
});
s.bind(0, '0.0.0.0', () => {
  const c = dgram.createSocket('udp4');
  const tick = setInterval(() => (ready ? clearInterval(tick) : c.send('control', s.address().port, '127.0.0.1')), 100);
});
const finish = () => {
  for (const label of got) console.log(`got ${label}`);
  console.log('listener done');
  process.exit(0);
};
process.on('SIGTERM', finish);
setTimeout(finish, 120000);
JS

if [ "$net_ok" -eq 1 ]; then
  name="izi-fence-$$-$RANDOM"
  udp_name="izi-fence-udp-$$-$RANDOM"
  # shellcheck disable=SC2329 # runs from the trap
  cleanup() { "$DOCKER" rm -f "$name" "$udp_name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  # No --rm: its output is read after it stops.
  udp_port=
  if "$DOCKER" run -d --pull never --init --name "$udp_name" --label izi-screenshots --network host \
    --cap-drop ALL --security-opt no-new-privileges --read-only --memory 256m --pids-limit 64 \
    "$IMAGE" node -e "$LISTENER" >/dev/null 2>&1; then
    for _ in $(seq 1 50); do
      first="$("$DOCKER" logs "$udp_name" 2>/dev/null | head -n 1 || true)"
      if [[ "$first" =~ ^ready\ ([0-9]+)$ ]]; then
        udp_port="${BASH_REMATCH[1]}"
        break
      fi
      sleep 0.2
    done
  fi
  out="$("$DOCKER" run --pull never --rm --init --name "$name" --label izi-screenshots --network "$NETWORK" \
    --cap-drop ALL --security-opt no-new-privileges --memory 512m --pids-limit 256 \
    -e FENCE_HOST="${host_targets[*]}" -e FENCE_LAN="${lan_targets[*]}" \
    -e FENCE_EXTRA="${extra_targets[*]}" -e FENCE_UDP_PORT="$udp_port" \
    "$IMAGE" node -e "$PROBE" 2>&1)" || true
  if [ "$(printf '%s\n' "$out" | tail -n 1)" = "probe done" ]; then
    while IFS= read -r line; do
      case "$line" in [234567]:*) failed+=("$line") ;; esac
    done <<<"$out"
  else
    why="$(printf '%s\n' "$out" | tail -n 3 | tr '\n' ' ')"
    for n in 2 3 4 5 6 7; do failed+=("$n: not checked, the probe container did not run: $why"); done
  fi
  # What reached the host over UDP. Only the listener's own lines count; labels are ours, never addresses.
  if [ -z "$udp_port" ]; then
    failed+=("6: not checked, the listener on the host did not start or did not get its own datagram")
  elif [ "${#host_targets[@]}" -eq 0 ]; then
    failed+=("6: no host address to check")
  else
    "$DOCKER" stop --time 5 "$udp_name" >/dev/null 2>&1 || true
    heard="$("$DOCKER" logs "$udp_name" 2>/dev/null || true)"
    if [ "$(printf '%s\n' "$heard" | tail -n 1)" != "listener done" ]; then
      failed+=("6: not checked, the listener on the host did not finish")
    else
      arrived="$(printf '%s\n' "$heard" | sed -n 's/^got \([a-z0-9-]*\)$/\1/p' | paste -sd, - | sed 's/,/, /g')"
      [ -z "$arrived" ] || failed+=("6: datagrams reached the host at: $arrived")
    fi
  fi
else
  for n in 2 3 4 5 6 7; do failed+=("$n: not checked, the network is missing"); done
fi

if [ "${#failed[@]}" -eq 0 ]; then
  echo "fence holds: the internet answers; ${#host_targets[@]} host, ${#lan_targets[@]} LAN and ${#extra_targets[@]} extra addresses do not (TCP, ICMP; UDP to the host); no IPv6"
  exit 0
fi
# One line per failed check, in check order.
printf '%s\n' "${failed[@]}" | awk '{
  k = substr($0, 1, 1); rest = substr($0, 4)
  if (k in m) m[k] = m[k] "; " rest; else m[k] = rest
} END { for (k = 1; k <= 7; k++) if (k in m) print k ": " m[k] }'
exit 1
