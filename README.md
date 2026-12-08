# Io Dev Container

A [Dev Container](https://containers.dev/) for experimenting with the [Io programming language](https://iolanguage.org/) — no local setup required.

## What is Io?

Io is a small, prototype-based language inspired by Smalltalk, Self, and Lisp. Everything is an object, and computation happens entirely through message passing. It's worth a look if you're curious about how far that idea can be taken.

```io
"Hello, World!" println
```

## What's inside

| Component | Details |
|---|---|
| Io (CLI) | Built from source, runs via [wasmtime](https://wasmtime.dev/) as a WebAssembly binary |
| Io (browser REPL) | Served at `http://localhost:8000`, opens automatically on container start |
| [WASI SDK](https://github.com/WebAssembly/wasi-sdk) v33 | Used to compile Io to WASM |
| VS Code extensions | C/C++ tools, WebAssembly language support |
| Node.js / npm | |
| [`@on-the-ground/io-nodejs`](https://www.npmjs.com/package/@on-the-ground/io-nodejs) | `1.0.0-rc.1` in `/opt/io-nodejs`, using the WASM bundled with `@iolanguage/io` |
| Io language pack | `/opt/io-language-pack`: rules, checks and examples for coding agents ([io-language-pack/](io-language-pack/README.md)) |

## Getting started

### Prerequisites

- [Docker](https://www.docker.com/)
- [VS Code](https://code.visualstudio.com/) with the [Dev Containers extension](https://marketplace.visualstudio.com/items?itemName=ms-vscode-remote.remote-containers)

### Open in Dev Container

1. Clone this repository
2. Open the folder in VS Code
3. When prompted, click **Reopen in Container** (or run `Dev Containers: Reopen in Container` from the command palette)

Or open it with [DevPod](https://devpod.sh/) for a IDE-agnostic alternative.

The browser REPL starts automatically and opens at `http://localhost:8000`.

## Usage

**Browser REPL** — open `http://localhost:8000` in your browser and start typing Io code.

**CLI** — open a terminal inside the container:

```sh
io
```

```io
Io> 2 + 2
==> 4
Io> list(1, 2, 3) select(x, x > 1) println
==> list(2, 3)
```

**Run a file:**

```sh
io hello.io
```

## Io language pack for coding agents

`io-language-pack/` is a tool-neutral knowledge base for agents writing Io or
io-nodejs code: hard rules, design principles, pitfalls and a runnable example.
Every runtime claim is backed by an executable check. In the container:

```sh
cat /opt/io-language-pack/AGENTS.md   # what agents read first
io-pack-check                         # re-verify every rule on this image's runtime
io-agent-init                         # point your project's AGENTS.md at the pack
```

Agent CLIs that read per-user instruction files (Codex, Gemini CLI, Claude Code)
get a short pointer to the pack at image build. See
[io-language-pack/README.md](io-language-pack/README.md).

## Building the image

The build context is the repository root:

```sh
docker build -f .devcontainer/Dockerfile -t joohyungpark/io-devcontainer:latest .
```

For builds through an HTTPS proxy that uses a custom CA, pass a trusted certificate
bundle with `--secret id=io_build_ca,src=/path/to/ca-bundle.pem`. BuildKit mounts the
bundle for dependency downloads and leaves it out of the resulting image.

| Build arg | Default | Meaning |
|---|---|---|
| `IO_REF` | `d04d311…` | Io source revision for the CLI and browser REPL. This is the source of the bundled Node runtime, `@iolanguage/io` 2026.12.7. |
| `IO_NODEJS_VERSION` | `1.0.0-rc.1` | Exact npm version installed in the image. |
| `WASI_SDK_VERSION` | `33` | |

The Node bridge loads its bundled WASM by default. To test a custom build with
the language pack, set `IO_WASM` to a scheduler-compatible WASM file. Check
`/opt/io-language-pack/VERSIONS` for the image's source revision, package versions
and bundled WASM path.

## License

[MIT](LICENSE)
