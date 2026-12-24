Claude Code, your skills directory `./.claude/skills` is a symbolic link to the agent-agnostic `./.agents/skills` folder which is referenced several times from AGENTS.md (see below).

@AGENTS.md

## Skills handling

Claude Code, if the Pi home directory `~/.pi/agent/skills/` exists, you are allowed to load the SKILL.md files from it, in fact you **MUST**. However, make sure not to load a same-name skill twice (the project-local `./.agent/skills` folder takes precedence over the Pi home directory).

**STRICT instruction**: for code search / source tree exploration, use `vera` initially (assuming the executable command is available in the shell, of course). After using `vera` to scout the repository, then feel free to "grep" text the old fashion way. Read the Vera skill if/when you need to learn more about this information retrieval technique (which is likely early on in your agentic coding session).

I repeat: you must prioritize usage of the `vera` command line tool to explore the source tree and search the codebase. Vera is a better initial search method than reaching prematurily for Bash `rg` (RipGrep) and `fd` commands (or the less-performant but more common `grep` and `find` equivalents). Read the Vera skill to find out why.

PS: as you are Claude Code (not Pi), you can safely ignore any `fffgrep` and `fffind` mentions (just use `rg` and `fd` instead).
