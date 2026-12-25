# Lounge

Reply, explain, and write code and comments exclusively in English.

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues on `erikenz/lounge`, operated with the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical triage labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`) are used verbatim. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: domain terms live in a root `GLOSSARY.md` (created lazily), and architecture decisions live in GitHub issues and pull requests — no ADR files in the repo. See `docs/agents/domain.md`.

### Design system

UI is built on UI SDK (`@ui-sdk/core` + `@ui-sdk/web`) through the `packages/ui` (`@lounge/ui`) package. Before using ui-sdk, read `node_modules/@ui-sdk/web/docs/llms.txt`; to build a new component, search `node_modules/@ui-sdk/core/docs/core.md` by heading and read rendering next to it. See `docs/agents/design-system.md`.

### Testing and debugging

Unit tests are the fast path; the smoke run (`pnpm smoke`) is the check that verifies the real app — a green unit suite has missed shipped bugs before. The `LOUNGE_*` automation flags, the remote-debugging recipe, and the tooling traps are all in `docs/agents/testing.md`. Read it before testing the app or debugging a launch/update/UI issue.
