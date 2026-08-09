# CloseRouter

> Public alpha: `v0.1.0-alpha.1`. Use locally and do not expose the service
> directly to the public internet.

CloseRouter is a local-first personal AI gateway. It keeps upstream provider
credentials in one place and exposes a stable API surface to every client:

```text
base URL + CloseRouter key + model
```

It is intentionally not a public model marketplace. Think of it as a better
local-first BYOK router: cloud API keys, LAN endpoints, and models running on
the same machine all appear in one catalog, while credentials and telemetry
remain under the user's control.

## Product contract

CloseRouter must make these statements true:

1. A client never needs an upstream provider key.
2. Changing an upstream key or routing policy does not require reconfiguring
   every client.
3. A physical model can be addressed explicitly, while a stable alias such as
   `code`, `fast`, or `cheap` can resolve to a routing policy.
4. Every downstream client uses the same OpenAI-compatible API contract;
   provider-specific differences exist only behind the gateway.
5. A user can see request activity, token usage, estimated cost, latency,
   errors, and fallback behavior across all providers.
6. Multi-model comparison is available without breaking standard API response
   shapes.
7. The service is safe to run locally by default and does not store prompts or
   responses unless the user explicitly enables content logging.
8. Local models are first-class deployments with local performance metrics and
   routing rules that can prohibit any cloud fallback.

## Intended client experience

```text
Base URL: http://127.0.0.1:8787/v1
API key:  cr_live_...
Model:    code
```

That is the entire downstream configuration. Provider URLs, provider keys, and
provider-native protocols never leave CloseRouter.

After a provider is added, CloseRouter fetches its available models, normalizes
them into one catalog, and exposes that catalog from `GET /v1/models`. A client
selects any returned model by changing only its `model` value.

## Model addressing

Physical upstream models use a namespaced identifier:

```text
openai/gpt-5
anthropic/claude-sonnet
google/gemini-pro
deepseek/deepseek-chat
openrouter/anthropic/claude-sonnet
local-ollama/qwen3-coder
lan-vllm/deepseek-coder
```

Aliases resolve to ordered routes:

```yaml
code:
  primary: anthropic/claude-sonnet
  fallback:
    - openrouter/anthropic/claude-sonnet
    - deepseek/deepseek-chat
```

Aliases are the preferred model names for long-lived client configuration.
Physical IDs are available when deterministic provider selection is required.

## Scope

The implementation scope and acceptance criteria are in
[`docs/mvp.md`](docs/mvp.md). Architecture, security, routing, and telemetry
decisions are in [`docs/architecture.md`](docs/architecture.md). The proposed
HTTP contract is in [`docs/api.md`](docs/api.md). Product differentiation is in
[`docs/positioning.md`](docs/positioning.md). The detailed accounting model is
in [`docs/ledger.md`](docs/ledger.md). Current engineering coverage and next
steps are tracked in [`docs/implementation-status.md`](docs/implementation-status.md).

## Implementation

- TypeScript gateway and control-plane API on Node.js 22.5+
- React + Vite dashboard served by the same process
- Built-in `node:sqlite` storage in WAL mode
- One local process serving both API and dashboard

The northbound API is always OpenAI-compatible. The first southbound adapters
are `openai-compatible`, `anthropic`, and `ollama`. The generic adapter also
connects LM Studio, vLLM, LocalAI, and other local or LAN runtimes. Later
adapters can translate the same unified request into Gemini or other
provider-native protocols.

## Non-goals for the first release

- Public marketplace or provider billing
- Team RBAC and multi-tenant isolation
- Reselling upstream capacity
- Subscription-account or OAuth credential replay
- Automatic semantic routing based on prompt content
- Distributed gateway deployment
- Client configuration switching

## License

No open-source license has been selected yet. Until a license is added, the
repository is source-available for evaluation but no additional rights are
granted. This will be resolved before a stable release.

## Quick start

```bash
pnpm install
cp .env.example .env
```

Set strong, independent values in `.env` for the administrator token, provider
secret encryption key, virtual-key hash pepper, and bootstrap client key. Load
the file into your environment, then run:

```bash
pnpm build
pnpm start
```

The dashboard is at `http://127.0.0.1:8787`. Its administrator token is kept in
browser session storage only.

Docker is also supported:

```bash
docker compose up --build -d
```

Add and discover an OpenAI-compatible provider:

```bash
curl -X POST http://127.0.0.1:8787/admin/v1/providers \
  -H "Authorization: Bearer $CLOSEROUTER_ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "slug": "my-provider",
    "adapterType": "openai-compatible",
    "baseUrl": "https://provider.example/v1",
    "apiKey": "provider-key",
    "locality": "cloud"
  }'
```

Refresh the returned provider ID and list the unified catalog:

```bash
curl -X POST http://127.0.0.1:8787/admin/v1/providers/PROVIDER_ID/refresh-models \
  -H "Authorization: Bearer $CLOSEROUTER_ADMIN_TOKEN"

curl http://127.0.0.1:8787/v1/models \
  -H "Authorization: Bearer $CLOSEROUTER_BOOTSTRAP_KEY"
```

For Ollama, use `adapterType: "ollama"`, a base URL such as
`http://127.0.0.1:11434`, `locality: "local"`, and omit `apiKey`.

## Current status

The first runnable vertical slice is implemented:

- encrypted BYOK provider creation;
- OpenAI-compatible and Ollama model discovery;
- unified authenticated `/v1/models`;
- Chat Completions, Responses, and Embeddings proxy paths;
- SSE pass-through and request cancellation;
- hashed CloseRouter virtual keys;
- append-oriented SQLite request/attempt/usage/routing ledger;
- administrator usage, provider, deployment, request, and key endpoints;
- monthly Token accounting by Provider API, virtual key, model, client,
  project, and day;
- local responsive dashboard;
- unit and end-to-end integration tests.

Aliases, fallback, parallel/race execution, provider-native Anthropic
translation, streaming usage extraction, pricing, and reconciliation remain
planned work.
