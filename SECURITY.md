# Security

## Reporting a problem

Please do not open a public issue for a security problem.

Report it privately: on the repository's page, open the **Security** tab and choose **Report a vulnerability**. That goes to the maintainer only.

Say what you found, how to reproduce it, and what it lets someone do. You will get an answer there.

## What is in scope

- The code in `apps/`, `packages/`, `deploy/` and `scripts/`.
- The workflows in `.github/`.

`legacy/` is old code that no longer runs anywhere. It is kept for reference and gets no fixes. The keys that its history holds are revoked.

## Pull requests from forks

Workflows do not run for a pull request from a fork until the maintainer approves the run.
