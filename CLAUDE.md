Claude Code, your skills directory `./.claude/skills` is a symbolic link to the agent-agnostic `./.agents/skills` folder which is referenced several times from AGENTS.md (see below).

@AGENTS.md

## Skills handling

Claude Code, if the Pi home directory `~/.pi/agent/skills/` exists, you are allowed to load the SKILL.md files from it, in fact you **MUST**. However, make sure not to load a same-name skill twice (the project-local `./.agent/skills` folder takes precedence over the Pi home directory).
