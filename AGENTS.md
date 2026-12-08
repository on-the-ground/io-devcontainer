# Agent notes for io-devcontainer

This repository builds a dev container for the Io language: Io compiled to WASM,
the `@on-the-ground/io-nodejs` bridge, and an Io language pack for coding agents.

- Writing or reviewing Io (`*.io`), or Node code that uses io-nodejs? Read
  `io-language-pack/AGENTS.md` first. Inside the container the same pack is at
  `/opt/io-language-pack`, and `io-pack-check <ID>` re-verifies its rules.
- Changing the image: `.devcontainer/Dockerfile`. The build context is the
  repository root (see README). Keep `IO_REF` aligned with the Io source revision of the bundled Node runtime. After any change to the Io or io-nodejs version, run
  `io-pack-check` and `node /opt/io-language-pack/examples/orders/test.mjs` in the
  new image.
- Changing the pack: every runtime claim needs a case in
  `io-language-pack/checks/cases.mjs`, and its id cited in the text.
