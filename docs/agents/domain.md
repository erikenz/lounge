# Domain Docs

How the engineering skills should consume this repo's domain documentation when exploring the codebase.

## Before exploring, read these

- **`GLOSSARY.md`** at the repo root — created lazily by the domain-modeling skill when a term actually gets resolved; proceed silently if it does not exist yet.
- **Architecture decisions**: this repo intentionally keeps no ADR files. Decisions and their rationale live in GitHub issues and pull requests on `erikenz/lounge`; use `gh` (see `docs/agents/issue-tracker.md`) to search and read the issues and PRs touching the area you are about to work in.

If `GLOSSARY.md` does not exist yet, **proceed silently**. Don't flag its absence; don't suggest creating it upfront. The `/domain-modeling` skill (reached via `/grill-with-docs` and `/improve-codebase-architecture`) creates it lazily when terms actually get resolved.

## File structure

Single-context repo with no ADR directory:

```
/
├── GLOSSARY.md          (lazy — may not exist yet)
├── docs/agents/         (skill configuration)
├── apps/                (Electron apps: music, watch)
├── packages/            (workspace packages: core, i18n, ipc, plugin-kit, shell, store, testing, ui)
├── plugins/             (first-party plugins: shared, music, watch)
└── tools/               (fixture-recorder CLI)
```

Do not create `docs/adr/` or ADR files. Record architecture decisions and their trade-offs in the issue or PR description where the work happens instead of adding a file to the repo.

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in `GLOSSARY.md`. Don't drift to synonyms the glossary explicitly avoids.

If the concept isn't in the glossary yet, that's a signal: either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/domain-modeling`).

## Flag decision conflicts

If your output contradicts a decision recorded in an issue or PR, surface it explicitly rather than silently overriding:

> _Contradicts #123 (why the queue resolver ignores empty non-continuation responses), but worth reopening because…_
