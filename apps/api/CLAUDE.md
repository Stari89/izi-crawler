# apps/api

## Migrations

- Write migrations by hand, or review them line by line after `migration:generate`.
- Never edit a migration after it has run on beta. Add a new one instead.
- `synchronize` is always off, in every environment.
- Don't rely on down migrations. The way back is the pre-deploy database dump (see `deploy/README.md`).
