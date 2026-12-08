# Domain Docs

How the engineering skills should consume this repo's domain documentation when exploring the codebase.

## Before exploring, read these

- **`GLOSSARY.md`** at the repo root — created lazily by the domain-modeling skill when a term actually gets resolved; proceed silently if it does not exist yet.
- **`docs/DECISIONS.md`** — this repo's architecture-decision record (ADR log). Entries are numbered and ordered; entry 8 covers the plugin framework. Read entries that touch the area you are about to work in, and flag conflicts explicitly before revisiting a decision.

## File structure

Single-context repo:

```
/
├── GLOSSARY.md          (lazy — may not exist yet)
├── docs/
│   ├── DECISIONS.md     ← the ADR log
│   ├── PRIVACY.md
│   ├── RESEARCH-1.md
│   └── RESEARCH-2.md
└── ...
```

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in `GLOSSARY.md` and the established vocabulary of `docs/DECISIONS.md` (writer seam, integration core, overlay, plugin context, InnerTube). Don't drift to synonyms the docs avoid.

If the concept you need isn't recorded yet, that's a signal: either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for domain modeling).

## Flag ADR conflicts

If your output contradicts a recorded decision in `docs/DECISIONS.md`, surface it explicitly rather than silently overriding, and record the revision as a new (or superseding) entry when the change is accepted.
