# Implementation status

## Working vertical slice

The current code can:

1. bootstrap a hashed CloseRouter virtual key;
2. create an encrypted cloud or local provider account;
3. fetch models through an OpenAI-compatible or Ollama adapter;
4. publish discovered models from `GET /v1/models`;
5. route standard OpenAI-compatible requests by namespaced model ID;
6. pass through SSE streams and propagate cancellation;
7. record request, attempt, usage, and routing facts in SQLite;
8. serve administrator summaries and a local dashboard.
9. report monthly token usage by provider API account, virtual key, model,
   client, project, and day.

## Verified

- strict TypeScript type check;
- 18 database, provider, security, and end-to-end tests;
- server and dashboard production builds;
- compiled-process smoke test for health, dashboard, model catalog, and usage
  summary endpoints.

## Next implementation order

1. Stream-aware usage extraction for OpenAI-compatible SSE.
2. Provider pricing catalog and immutable cost entries.
3. Alias storage and deterministic fallback before stream commitment.
4. Anthropic upstream translation and compatibility fixtures.
5. Locality policies (`local_only`, `lan_only`, `prefer_local`).
6. Parallel and race request branches.
7. Daily rollups, export, retention, and provider reconciliation.
