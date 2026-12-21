# AGENTS.md

## Versioning

- The app version displayed in the header is stored in `src/version.txt` (format `1.N`, e.g. `1.15`).
- The repo includes a pre-commit hook at `scripts/git-hooks/pre-commit` that increments `src/version.txt` on every commit when enabled locally via `git config --local core.hooksPath scripts/git-hooks`.
- **Before committing or pushing**, check whether `core.hooksPath` is configured. If the hook did not automatically bump `src/version.txt`, increment the minor number in `src/version.txt` once per push (or confirm with the user if multiple commits are being pushed).

## Verification Commands

- Typecheck: `npm run typecheck`
- Tests: `npm test` (or `npx vitest run <path>`)
- Build: `npm run build`
