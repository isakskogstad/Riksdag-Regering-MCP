# Repository guidelines

## Layout

One npm package at the repository root.

- `src/index.ts` – CLI entry. Starts stdio by default, Streamable HTTP with `--http`.
- `src/server.ts` – builds the `McpServer`, registers tools, holds the server instructions.
- `src/http.ts` – stateless Streamable HTTP transport on Express.
- `src/tools/` – tool registration: names, descriptions, Zod input schemas. No data logic.
- `src/lib/riksdagen.ts`, `src/lib/regeringen.ts` – API clients that return the compact shapes the tools answer with.
- `src/lib/http.ts` – fetch with timeout, retry, cache and the error classes.
- `src/lib/text.ts`, `src/lib/reference.ts` – text helpers and static code tables.
- `tests/` – Vitest unit tests with a stubbed `fetch`. No network.
- `scripts/smoke.mjs` – calls every tool against the live APIs.

## Commands

```bash
npm ci
npm run typecheck
npm test            # offline unit tests
npm run build
npm run smoke       # live APIs, needs a build first
npm run dev         # stdio from source
npm run dev:http    # HTTP on :3000 from source
```

Run `typecheck`, `test`, `build` and `smoke` before opening a pull request.

## Conventions

- Tool names, parameter names, descriptions and response keys are in Swedish (ASCII keys, e.g. `traffar`, `nasta_sida`). Code, comments and commits are in English.
- Verify upstream behaviour with a real request before relying on a parameter. Riksdagen's API silently ignores parameters it does not know (`organ` vs `org`, `nummer` vs `nr`), and returns a bare object instead of an array for single hits – use `asArray`.
- Tools return compact JSON through `run()` in `src/tools/shared.ts`. Throw `NotFoundError`, `InputError` or `UpstreamError` with a message that tells the model what to do next; they become `isError` results.
- Keep responses small: cap lists, cut summaries with `excerpt`, return long texts in windows with `sliceText`.
- The version lives in `package.json`, `server.json` (twice) and `src/lib/version.ts`. A test fails if they differ.
- Every new tool needs unit tests for parameter mapping, the response shape and at least one failure, plus a line in `scripts/smoke.mjs`.

## Releasing

1. Bump the version in the four places above and add a section to `CHANGELOG.md`.
2. `npm publish` (runs build and tests first).
3. Create a GitHub release – the `Publish to MCP Registry` workflow publishes `server.json`.
