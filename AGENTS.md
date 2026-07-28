# Repository Instructions

This repository packages private Pi extensions, skills, and standard agent profiles.

- Never add credentials, sessions, trust decisions, model caches, or machine-local `subagents.json` files.
- Keep concrete standard-agent model choices out of bundled profile Markdown.
- Machine-local profiles must continue to override bundled profiles by frontmatter `name`.
- Orca integrations are intentionally outside this package.
- Run `npm run check` after changes.
