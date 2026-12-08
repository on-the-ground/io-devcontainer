# Io language pack

A knowledge base for coding agents (and people) working with the
[Io language](https://iolanguage.org/) in this dev container. It covers plain Io
and Io embedded in Node.js through
[`@on-the-ground/io-nodejs`](https://www.npmjs.com/package/@on-the-ground/io-nodejs).

It is plain Markdown plus an executable check suite. Nothing in it is specific to
one agent product.

## Layout

```
AGENTS.md            entry point: hard rules, task routing, how to verify
SKILL.md             same entry, in Agent Skills format (front matter + pointer)
docs/
  principles.md      design: message-first, Io = domain / JS = platform, errors, state
  language.md        working language reference with the traps marked
  concurrency.md     coroutines, @ / @@, futures, JS await, cancellation
  node-bridge.md     io-nodejs API, call contract, output, workers, timeouts, adapters
  pitfalls.md        symptom -> cause -> fix
  rationale.md       why Io is designed this way (background, not rules)
  sources.md         provenance, corrections to earlier notes, runtime versions
examples/orders/     runnable domain + HTTP adapter + test (node test.mjs)
checks/              run.mjs + cases.mjs: every runtime claim as an executable case
bin/                 install.sh (image build), io-pack-check, io-agent-init
templates/           text written into AGENTS.md / per-user agent files
VERSIONS             written at image build: Io commit, io-nodejs version
```

## How agents find it in the container

`bin/install.sh` (run by the Dockerfile) sets up:

- `/opt/io-language-pack` (this directory) and `$IO_LANGUAGE_PACK`;
- the commands `io-pack-check` and `io-agent-init`;
- short pointer files for agent CLIs that read per-user instructions
  (`~/.codex/AGENTS.md`, `~/.gemini/GEMINI.md`, `~/.claude/CLAUDE.md`), plus a
  `~/.claude/skills/io-language` link for tools that load `SKILL.md`. Existing
  files are never overwritten.

In a project, run `io-agent-init` to add (or refresh) an "Io language pack" section
in the project's `AGENTS.md`, the cross-tool convention most agents read.
`io-agent-init --vendor` also copies the pack into `./.io-language-pack/`, so agents
outside this container (CI, cloud agents) see the same rules.

## Verifying

```sh
io-pack-check              # all claims, about 1 minute
io-pack-check C-           # concurrency claims only
io-pack-check --json       # for tools
node examples/orders/test.mjs
```

The pack targets `@on-the-ground/io-nodejs` 1.2.0 with bundled
`@iolanguage/io` 2026.12.7. The image uses exact versions. Re-run the checks
when changing the bridge, WASM or source revision. `VERSIONS` records the image's
defaults.

## Updating

1. Change the runtime (or bump `IO_NODEJS_VERSION` / `IO_REF` in the Dockerfile).
2. Rebuild, then run `io-pack-check` and the example test.
3. For each failure, fix the text that cites that id (and `docs/sources.md`), not
   just the expectation.
4. New rules about runtime behaviour get a case in `checks/cases.mjs` first.
