<!-- io-language-pack:begin -->
## Io language pack

This project contains Io code (`*.io`) and/or Node.js code that embeds Io through
`@on-the-ground/io-nodejs`. Before writing, reviewing or debugging either:

1. Read `{{PACK}}/AGENTS.md` (rules, in priority order) and follow the links it
   gives for the task at hand.
2. A rule tagged with a check id such as `[C-ACTOR-EXCEPTION]` depends on runtime
   behaviour. If the runtime may differ from the one the pack was verified on,
   run `io-pack-check <ID>` (or `node {{PACK}}/checks/run.mjs <ID>`) and trust
   the result over the text.
3. Run new Io snippets before relying on them: `io -e '<code>'` for plain Io,
   `node` with io-nodejs for anything that touches `JS`, `jsfunction` or `await`.
<!-- io-language-pack:end -->
