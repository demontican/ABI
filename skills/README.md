# Skills

Each folder here holds one skill in the common `SKILL.md` format (frontmatter `name` and
`description`, then Markdown instructions). ABI imports these folders into its skill
library at startup (idempotent; changed files are re-imported) and shows them under
**Skills** in the UI, where each one can be turned off.

To add a skill: drop its folder (with `SKILL.md`, and its license) here and restart ABI.
Add a `PROVENANCE.md` with a `Source:` line so the library records where it came from.
Set `ABI_SKILLS_DIR` to use another folder.

Skills are instructions only. They cannot add tools or change permissions: every tool
call still goes through the permission policy.
