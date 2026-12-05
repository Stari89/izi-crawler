# deploy

Files that run on the host, outside the Docker images.

- `caddy/izi-crawler.caddy`: Caddy site file for izi-crawler.dko.si.
- `www/`: static document root served by that site (placeholder page for now).

Until the self-hosted runner exists, the host copies are installed by hand. They must stay identical to the files here.

## Per-environment Compose projects (staging, beta)

- `compose.yml`: the Compose project for one environment (PostgreSQL+PostGIS, Garage, API, and a one-off `migrate` service).
- `garage/garage.toml`: Garage config shared by staging and beta.
- `env.template`: the `.env` template; secrets are empty and filled by `init-env.sh`.
- `scripts/`: `lib.sh` (helpers), `init-env.sh`, `compose.sh`; `scripts/test/rehearse-stack.sh` rehearses the whole stack in a temp directory (never run it on the mini PC).

Host layout, under `IZI_ROOT` (default `/srv/izi-crawler`):

```
<IZI_ROOT>/<env>/
  compose.yml      copy of deploy/compose.yml
  garage.toml      copy of deploy/garage/garage.toml
  .env             secrets and host ports, mode 600, never committed
  deployed.env     IMAGE_TAG=<tag>, written by the deploy after it succeeds
  data/postgres/   PostgreSQL data
  data/garage/     Garage data
```

Create an environment's `.env` (refuses if it exists, never prints a secret):

```sh
deploy/scripts/init-env.sh staging
```

Run Compose for an environment (adds the project name, compose file and both env files):

```sh
deploy/scripts/compose.sh staging ps
deploy/scripts/compose.sh staging run --rm migrate
```

Host ports are bound to 127.0.0.1: staging API 3100 and Garage S3 9100, beta 3200 and 9200.
