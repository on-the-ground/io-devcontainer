---
name: io-language
description: Rules, checks and examples for writing Io (*.io) code and Node.js code that embeds Io through @on-the-ground/io-nodejs. Use when creating, reviewing or debugging Io source, Io actors/futures/await, or JS<->Io bridge code (IoPool.load, call, eval, onOutput).
---

# Io language pack

Read `AGENTS.md` in this directory first. It holds the hard rules (in priority
order), a table of which doc to open for which task, and how to verify a rule on
the installed runtime with `checks/run.mjs <ID>` (`io-pack-check <ID>` on PATH).

This file only exists so tools that load Agent Skills (`SKILL.md`) can find the
pack. The content is plain Markdown and tool-neutral.
