# deploy

Files that run on the host, outside the Docker images.

- `caddy/izi-crawler.caddy`: Caddy site file for izi-crawler.dko.si.
- `www/`: static document root served by that site (placeholder page for now).

Until the self-hosted runner exists, the host copies are installed by hand. They must stay identical to the files here.
