---
description: Extract non-obvious learnings from session to DEVELOPMENT.md files to build codebase understanding
---

Analyze this session and extract non-obvious learnings to add to DEVELOPMENT.md files.

Read the nearest DEVELOPMENT.md and the guides in its parent directories up to the repository root. Keep AGENTS.md and CLAUDE.md limited to the repository rule. Save each finding at the narrowest level that applies.

- Project-wide learnings → root DEVELOPMENT.md
- Package/module-specific → packages/foo/DEVELOPMENT.md
- Feature-specific → src/auth/DEVELOPMENT.md

What counts as a learning (non-obvious discoveries only):

- Hidden relationships between files or modules
- Execution paths that differ from how code appears
- Non-obvious configuration, env vars, or flags
- Debugging breakthroughs when error messages were misleading
- API/tool quirks and workarounds
- Build/test commands not in README
- Architectural decisions and constraints
- Files that must change together

What NOT to include:

- Obvious facts from documentation
- Standard language/framework behavior
- Things already in a DEVELOPMENT.md
- Verbose explanations
- Session-specific details

Process:

1. Review session for discoveries, errors that took multiple attempts, unexpected connections
2. Determine scope - what directory does each learning apply to?
3. Read existing DEVELOPMENT.md files at relevant levels
4. Create or update DEVELOPMENT.md at the appropriate level
5. Keep entries to 1-3 lines per insight

After updating, summarize which DEVELOPMENT.md files were created/updated and how many learnings per file.

$ARGUMENTS
