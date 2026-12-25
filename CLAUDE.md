# CLAUDE.md

## Commands

```bash
pnpm typecheck && pnpm lint:ci && pnpm test   # same checks as CI
pnpm test:e2e     # builds, then deletes branches for real in a throwaway repository
pnpm start:mock   # try the CLI by hand in a throwaway repository
```

This tool deletes local git branches. Never run `pnpm start` or `dist/main.js` inside this repository or any other real one. When a change affects what gets deleted or how, add a scenario to `scripts/deletion.e2e.mjs`.

## Owner-only operations

Merging, publishing to npm, pushing to `main` or tags, and changing repository settings are done by the owner only. A hook in `.claude/` blocks them; do not look for a way around it. It also blocks GitHub commands it cannot read, so run them one at a time, without variables, `$( )` or heredocs. The daily automated development is described in [docs/AUTO_DEV.md](docs/AUTO_DEV.md) (Japanese).

## Commit message / PR title convention

Follow Conventional Commits, with the related issue number as a prefix:

```
<type>: issue-<issue number> : <what you did>
```

- `<type>`: `feat`, `fix`, `refactor`, `docs`, `test`, `chore`, etc. (standard Conventional Commits types)
- `<issue number>`: the GitHub issue number this work addresses (e.g. `38`)
- Example: `feat: issue-38 : Add update notifications for newer package versions`

Apply this format to both:
- **Commit messages** (the summary line)
- **Pull request titles**

## Closing issues from a PR

When a PR fully resolves a GitHub issue, include a closing keyword in the PR body (not just a mention) so the issue auto-closes on merge:

```
Closes #<issue number>
```

A plain-text mention like "Issue #38 への対応です" does NOT trigger GitHub's auto-close — it must be a recognized closing keyword (`Closes`, `Fixes`, `Resolves`, etc.) followed by `#<number>`.
