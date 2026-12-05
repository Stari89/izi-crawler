# Host Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the docs in line with the approved infrastructure design and prepare the mini PC: Docker installed, the NAS backup share mounted, and Caddy serving a placeholder at `https://izi-crawler.dko.si` with a valid certificate.

**Architecture:** Plan 1 of 5 for `docs/superpowers/specs/2026-12-05-infrastructure-design.md` (order of work, steps 1–2, plus the doc updates and a first Caddy site). Repo files change on the dev PC and get committed. Host changes are typed into the shared tmux session, one command at a time, with Damjan's OK before each task that changes the host.

**Tech Stack:** Ubuntu 24.04, Docker Engine + Compose plugin (Docker's apt repo), Caddy 2.11 (apt, systemd), NFS.

**Spec:** `docs/superpowers/specs/2026-12-05-infrastructure-design.md`

## Global Constraints

- Every mini PC command goes through `ssh <MINI_PC> 'tmux send-keys -t shared "<cmd>" Enter'`, and output is read with `ssh <MINI_PC> 'tmux capture-pane -p -t shared'`. No other SSH commands. Damjan types sudo passwords in PuTTY: after sending a `sudo` command, wait for him.
- Keep each command a single line: no heredocs through send-keys. Watch quoting: the command sits inside single quotes (ssh) and then double quotes (send-keys).
- Get Damjan's explicit OK at the start of Tasks 2, 3 and 4. They install packages, change `/etc/fstab` and change Caddy.
- The other services on the mini PC and the existing Caddy sites (see `CLAUDE.local.md`) must keep working. Check them after each host task.
- Published container ports always bind to `127.0.0.1`. Nothing in this plan publishes any.
- Never commit secrets.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

- **Docker changes iptables:** after the install, ufw must still block everything except the ports it allowed before. Task 2 checks this from outside by probing a port that isn't allowed.
- **The NAS is off or unreachable at boot:** the mini PC must still boot. Task 3 uses `nofail` and a mount timeout, and tests with `mount -a`.
- **Backups writing to the local disk when the share isn't mounted:** `/mnt/izi-backups` must be empty and not writable as a plain directory. Task 3 makes the mount point immutable (`chattr +i`) while it's unmounted.
- **A broken Caddy file taking an existing site down:** Task 4 always runs `caddy validate` before `reload`, and checks the existing sites afterwards.
- **Let's Encrypt rate limits after repeated failures:** Task 4 checks DNS and port 80 reachability before the first `reload` that adds a public hostname.

---

### Task 1: Update spec and CLAUDE.md to the approved design

**Files:**
- Modify: `docs/spec.md` ("Hosting and deployment" section, lines 88–93; "Technology", line 157 and line 158)
- Modify: `CLAUDE.md` ("Environments" and "Next steps")

**Interfaces:**
- Produces: docs that later plans and sessions read as the source of truth.

- [ ] **Step 1: Edit `docs/spec.md`**
  - "Hosting and deployment": environments are local dev (Docker Desktop on each developer's PC), staging and beta, both on the mini PC. Beta has production-grade data integrity (tested migrations, nightly NAS backups), and downtime is acceptable. Production hosting is still undecided, and the "portable by design" rule stays as written.
  - Line 157: "MinIO in development, staging and beta."
  - Line 158: replace the Cloudflare Tunnel bullet with: "**Exposure:** subdomains of `izi-crawler.dko.si` (wildcard DNS to the mini PC's static IP, router port forwarding 80/443, Caddy on the host for TLS and reverse proxy). Details in `docs/superpowers/specs/2026-12-05-infrastructure-design.md`."
- [ ] **Step 2: Edit `CLAUDE.md`**
  - "Environments" → Mini PC: "Runs staging and beta (see the infrastructure design). Production hosting gets chosen later, so nothing may depend on the mini PC."
  - Next steps: mark step 3 (check the mini PC) as done. Change step 6 to "Staging and beta on the mini PC: follow `docs/superpowers/specs/2026-12-05-infrastructure-design.md` and the plans in `docs/superpowers/plans/`." Remove Cloudflare Tunnel.
  - Keep the uncommitted shared-tmux bullet already in the file.
- [ ] **Step 3: Verify**
  Run: `grep -niE "cloudflare" docs/spec.md CLAUDE.md`
  Expected: no output, except a mention of the optional `cloudflared` quick tunnel for local dev if you added one.
- [ ] **Step 4: Commit**
  ```bash
  git add docs/spec.md CLAUDE.md
  git commit -m "Update spec and CLAUDE.md to the infrastructure design"
  ```

### Task 2: Install Docker Engine on the mini PC

**Files:** none in the repo. Host: `/etc/apt/keyrings/docker.asc`, `/etc/apt/sources.list.d/docker.sources`, `/etc/docker/daemon.json`.

**Interfaces:**
- Produces: `docker` and `docker compose` working under `sudo`, with log rotation. Plan 3 adds the runner user to the `docker` group. Don't add the admin user to it now.

- [ ] **Step 1: Ask Damjan for the OK to install Docker. Wait for it.**
- [ ] **Step 2: Baseline**, to compare against later:
  `sudo ufw status numbered; sudo ss -tlnp | sort; systemctl is-active caddy` plus the units of the other services listed in `CLAUDE.local.md`
  Save the output in your notes. Find out how each other service runs (a systemd unit or a screen/tmux session) from the `ss` output and record it in `CLAUDE.local.md`.
- [ ] **Step 3: Add Docker's key and repository**, one command per send-keys:
  - `sudo install -m 0755 -d /etc/apt/keyrings`
  - `sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc && sudo chmod a+r /etc/apt/keyrings/docker.asc`
  - `printf 'Types: deb\nURIs: https://download.docker.com/linux/ubuntu\nSuites: %s\nComponents: stable\nArchitectures: %s\nSigned-By: /etc/apt/keyrings/docker.asc\n' "$(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")" "$(dpkg --print-architecture)" | sudo tee /etc/apt/sources.list.d/docker.sources`
  - `sudo apt update`

  Expected: `apt update` lists `download.docker.com ... noble` with no errors.
- [ ] **Step 4: Install**
  `sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin`
- [ ] **Step 5: Log rotation**
  `printf '{\n  "log-driver": "json-file",\n  "log-opts": { "max-size": "10m", "max-file": "3" }\n}\n' | sudo tee /etc/docker/daemon.json && sudo systemctl restart docker`
- [ ] **Step 6: Verify Docker**
  `sudo docker run --rm hello-world && docker compose version && sudo docker info --format '{{.LoggingDriver}}'`
  Expected: "Hello from Docker!", a Compose v2 version, `json-file`.
- [ ] **Step 7: Verify that nothing else changed**
  - On the host: run the Step 2 baseline again. Expected: the same ufw rules and the same services active and listening.
  - From the dev PC (not over SSH): `curl -sI http://izi-crawler.dko.si` gives 200 (Caddy's default page).
  - From the dev PC on the LAN/VPN: `sudo docker run -d --rm --name porttest -p 8099:80 nginx:alpine` on the host, then `curl -m 5 http://<MINI_PC_IP>:8099` from the PC. **Expected: it answers.** This shows that Docker-published ports bypass ufw, and that every port in later plans must bind to `127.0.0.1`. Stop it: `sudo docker stop porttest`. Write the result into the design doc's Constraints line if it differs.
- [ ] **Step 8: Update memory** (`mini-pc-state.md`): Docker is installed, with the version and the date.

### Task 3: NAS backup share mounted at `/mnt/izi-backups`

**Files:** none in the repo. Host: `/etc/fstab`, `/mnt/izi-backups`.

**Interfaces:**
- Produces: `/mnt/izi-backups`, writable by root, mounted at boot if the NAS is up. Plan 4 writes `beta/daily`, `beta/weekly`, `beta/predeploy`, `beta/minio` and `secrets/` under it.

- [ ] **Step 1: Damjan creates the share on the NAS (`<NAS_IP>`)**: an NFS export named something like `izi-backups`, read/write for `<MINI_PC_IP>` only, not visible to family accounts. Ask him for the export path. Ask for the OK to edit `/etc/fstab`.
- [ ] **Step 2: Copy the style of the existing mounts**
  `grep -v '^#' /etc/fstab | grep nfs`
  Use the same NFS version and options as the existing NFS lines, plus `nofail,_netdev,x-systemd.mount-timeout=30`.
- [ ] **Step 3: Create the mount point and protect it**
  `sudo mkdir -p /mnt/izi-backups && sudo chattr +i /mnt/izi-backups`
- [ ] **Step 4: Add the fstab line** with `echo '<line>' | sudo tee -a /etc/fstab`, then `sudo systemctl daemon-reload && sudo mount -a`.
  Expected: no errors. `findmnt /mnt/izi-backups` shows the NAS export.
- [ ] **Step 5: Verify writing, and the unmounted case**
  - `sudo touch /mnt/izi-backups/.write-test && ls -la /mnt/izi-backups && sudo rm /mnt/izi-backups/.write-test`. Expected: it succeeds. If root squash blocks it, Damjan adjusts the export on the NAS (no_root_squash for this host, or map to a dedicated user). Record which.
  - `sudo umount /mnt/izi-backups && sudo touch /mnt/izi-backups/x`. Expected: "Operation not permitted". Then `sudo mount /mnt/izi-backups`.
- [ ] **Step 6: Check that the existing mounts are fine**: `findmnt -t nfs,nfs4`. All existing NFS mounts are still there.
- [ ] **Step 7: Update memory**: the share path, the mount options, the root-squash outcome.

### Task 4: Caddy serves a placeholder at `https://izi-crawler.dko.si`

**Files:**
- Create: `deploy/caddy/izi-crawler.caddy`
- Create: `deploy/www/index.html` (a placeholder; Plan 3 replaces it with the status page)
- Create: `deploy/README.md` (short: what lives in `deploy/`, and that the host copies are installed by hand until the runner exists)
- Host: `/etc/caddy/izi-crawler.caddy`, `/etc/caddy/Caddyfile` (one import line), `/srv/izi-crawler/www/`

**Interfaces:**
- Produces: `deploy/caddy/izi-crawler.caddy`, which Plan 3 extends with the API, S3 and web sites. The convention is that the host copy at `/etc/caddy/izi-crawler.caddy` is always a straight copy of the repo file. Also produces `/srv/izi-crawler/www` as the document root of `izi-crawler.dko.si`.

- [ ] **Step 1: Write `deploy/caddy/izi-crawler.caddy`**
  ```
  izi-crawler.dko.si {
  	root * /srv/izi-crawler/www
  	file_server
  	encode gzip
  }
  ```
  `deploy/www/index.html`: one page with the title "Izi Crawler" and the line "Coming soon."
- [ ] **Step 2: Commit** the three files: `git commit -m "Add Caddy site and placeholder page for izi-crawler.dko.si"`
- [ ] **Step 3: Ask Damjan for the OK to change Caddy. Then check before the first certificate request**
  - From the dev PC: `nslookup izi-crawler.dko.si` gives `<PUBLIC_IP>`. `curl -sI http://izi-crawler.dko.si` gives 200.
  - On the host: `sudo cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak-2026-12-05`
- [ ] **Step 4: Put the files on the host.** The repo is private and the host has no clone yet, so type them in:
  - `sudo mkdir -p /srv/izi-crawler/www`
  - `printf 'izi-crawler.dko.si {\n\troot * /srv/izi-crawler/www\n\tfile_server\n\tencode gzip\n}\n' | sudo tee /etc/caddy/izi-crawler.caddy`
  - `printf '%s\n' '<!doctype html><title>Izi Crawler</title><p>Coming soon.</p>' | sudo tee /srv/izi-crawler/www/index.html`
  - `echo 'import /etc/caddy/izi-crawler.caddy' | sudo tee -a /etc/caddy/Caddyfile`

  The host files must match the repo files: compare them with `cat` against the repo.
- [ ] **Step 5: Validate, then reload**
  `sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile && sudo systemctl reload caddy`
  Expected: "Valid configuration", and the reload exits 0. If validation fails, fix it, or restore from `Caddyfile.bak-2026-12-05`. Don't reload.
- [ ] **Step 6: Verify**
  - `journalctl -u caddy --since '-5 min' | grep -iE 'certificate obtained|error'`. Expected: "certificate obtained successfully" for `izi-crawler.dko.si`.
  - From the dev PC: `curl -s https://izi-crawler.dko.si` shows "Coming soon.", with no certificate warning. `curl -sI http://izi-crawler.dko.si` gives a 308 redirect to https.
  - Existing sites: each one listed in `CLAUDE.local.md` answers as it did before, checked with `curl -H 'Host: <site>' http://<MINI_PC_IP>`. `curl -sI http://<MINI_PC_IP>` gives 200 (the `:80` default page).
- [ ] **Step 7: Update memory**: Caddy now serves `izi-crawler.dko.si` over TLS, and the import line is in the Caddyfile.
