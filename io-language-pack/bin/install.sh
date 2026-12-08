#!/bin/sh
# Install the Io language pack into a dev container image (run as root at
# image build time). Safe to run again.
set -eu

PACK="${IO_LANGUAGE_PACK:-/opt/io-language-pack}"
IO_HOME="${IO_HOME:-/opt/io}"
IO_NODEJS_HOME="${IO_NODEJS_HOME:-/opt/io-nodejs}"
TARGET_USER="${IO_PACK_USER:-node}"
TARGET_HOME="$(getent passwd "$TARGET_USER" | cut -d: -f6 || true)"

# 1. Record what this pack is running against. Agents compare this with the
#    versions the docs were verified on (see README.md) and run io-pack-check.
IO_COMMIT="$(git -C "$IO_HOME" rev-parse HEAD)"
{
	echo "io_commit=$IO_COMMIT"
	node - "$IO_NODEJS_HOME" <<'NODE'
const { createRequire } = require("node:module");
const { join } = require("node:path");
const resolvePackage = createRequire(join(process.argv[2], "package.json"));
console.log("io_nodejs=" + resolvePackage(join(process.argv[2], "node_modules/@on-the-ground/io-nodejs/package.json")).version);
console.log("io_runtime=" + resolvePackage("@iolanguage/io/package.json").version);
console.log("io_wasm=" + (process.env.IO_WASM || resolvePackage.resolve("@iolanguage/io/io_browser.wasm")));
NODE
	echo "built_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
} > "$PACK/VERSIONS"

# 2. Commands on PATH.
chmod +x "$PACK/bin/io-agent-init" "$PACK/bin/io-pack-check"
ln -sf "$PACK/bin/io-agent-init" /usr/local/bin/io-agent-init
ln -sf "$PACK/bin/io-pack-check" /usr/local/bin/io-pack-check

# 3. Pointers for agent CLIs that read a per-user instructions file.
#    The pack itself is plain Markdown; these files only point at it.
[ -n "$TARGET_HOME" ] || exit 0
pointer="$PACK/templates/global-pointer.md"
for rel in .codex/AGENTS.md .gemini/GEMINI.md .claude/CLAUDE.md; do
	dest="$TARGET_HOME/$rel"
	mkdir -p "$(dirname "$dest")"
	[ -e "$dest" ] || cp "$pointer" "$dest"
done
# Tools that support the Agent Skills format (SKILL.md) can load the pack directly.
mkdir -p "$TARGET_HOME/.claude/skills"
ln -sfn "$PACK" "$TARGET_HOME/.claude/skills/io-language"
chown -R "$TARGET_USER:$TARGET_USER" "$TARGET_HOME/.codex" "$TARGET_HOME/.gemini" "$TARGET_HOME/.claude"
