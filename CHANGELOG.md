# Changelog

All notable changes to CloseRouter are documented here.

## 0.1.0-alpha.1 - 2026-08-09

Initial public alpha.

### Included

- One OpenAI-compatible URL and CloseRouter virtual key
- Encrypted BYOK provider accounts
- OpenAI-compatible and Ollama model discovery
- Unified cloud, LAN, and local model catalog
- Chat Completions, Responses, and Embeddings proxy paths
- SSE pass-through and client cancellation
- Append-oriented SQLite usage ledger
- Monthly Token reporting by provider account, virtual key, model, client,
  project, and day
- Local responsive dashboard
- Docker and local Node.js startup paths

### Known limitations

- No model aliases, fallback, or parallel/race execution yet
- Streaming usage extraction is incomplete
- Provider pricing and invoice reconciliation are not implemented
- Locality policies are documented but not yet enforced by the router
- Provider concurrency limits are stored but not yet enforced
- Provider management is currently API-first
- Tested primarily on macOS; broader platform coverage is pending
