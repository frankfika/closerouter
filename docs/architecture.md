# Architecture

## System boundaries

CloseRouter has a data plane and a control plane in one deployable service.

```text
OpenAI-compatible clients
  -> one unified API
  -> virtual-key authentication
  -> model resolution and routing
  -> provider adapters
  -> upstream providers

Each stage emits metadata
  -> usage recorder
  -> SQLite
  -> dashboard/control API
```

The data plane exposes one OpenAI-compatible API. The control plane manages
provider accounts, model discovery, deployments, aliases, virtual keys,
pricing, and reports. They share storage in the personal edition but have
separate authentication.

## Core domain model

### Provider account

A configured upstream credential and endpoint, for example `anthropic-main` or
`openrouter-personal`. Relevant fields:

```text
id, slug, adapter_type, base_url, encrypted_secret, enabled, locality,
request_timeout_ms, max_concurrency, created_at, updated_at
```

### Deployment

A model available through one provider account:

```text
id, provider_account_id, public_model_id, upstream_model_id,
capabilities_json, enabled, pricing_rule_id
```

Capabilities include streaming, tools, vision, embeddings, upstream protocol,
context window, and supported reasoning controls. Routing must consult
capabilities before sending the request.

Discovery metadata belongs to the deployment:

```text
discovery_source, discovered_at, last_seen_at, availability,
capability_source, raw_metadata_json
```

A successful refresh upserts returned models and marks previously known but
missing models unavailable. A failed refresh leaves the last successful
snapshot intact.

### Alias and route target

An alias is a stable public model name. Ordered route targets determine where a
request goes:

```text
model_alias(id, name, enabled)
route_target(alias_id, deployment_id, position, conditions_json)
```

The MVP only uses ordered targets. Keeping conditions as structured data leaves
room for future rules without putting arbitrary executable expressions in the
database.

### Virtual key

```text
id, prefix, secret_hash, label, enabled, expires_at,
budget_amount, budget_period, allowed_models_json, created_at, last_used_at
```

The returned key is `cr_live_<random>`. Lookup uses a non-secret prefix and
constant-time hash verification. Raw keys are never stored.

### Request and attempt

A downstream request may produce multiple upstream attempts because of retry,
fallback, or explicit parallel execution:

```text
request
  id, virtual_key_id, endpoint, requested_model, resolved_alias,
  mode, started_at, completed_at, status, error_category

attempt
  id, request_id, deployment_id, ordinal, started_at, first_token_at,
  completed_at, status, input_tokens, output_tokens, cached_tokens,
  reasoning_tokens, token_source, estimated_cost, pricing_version
```

This separation is required for accurate cost and reliability reporting. A
failed fallback attempt may still consume tokens and money.

## Request lifecycle

1. Assign or validate the incoming request ID.
2. Authenticate the virtual key and enforce expiry, budget, and model policy.
3. Parse the OpenAI-compatible request into an internal representation.
4. Resolve a physical deployment or alias route.
5. Validate required capabilities before sending data upstream.
6. Acquire provider concurrency capacity and issue the upstream request.
7. Translate upstream events into OpenAI-compatible response events.
8. Capture provider usage or estimate usage when necessary.
9. Persist request and attempt metadata asynchronously but durably enough that
   graceful shutdown flushes pending records.
10. Update aggregate views outside the latency-sensitive response path.

## Internal request representation

The internal representation preserves the unified OpenAI request plus extension
data needed by upstream adapters. It contains:

```text
messages/content blocks
system instructions
tools and tool choice
sampling controls
token limits
response format
reasoning controls
provider-specific extensions
stream preference
```

When the upstream is OpenAI-compatible, use a near-pass-through path and retain
unknown allowed fields. When provider-native translation is required, the
adapter must return an explicit unsupported-feature error for fields it cannot
represent.

## Routing semantics

### Retry versus fallback

- Retry means another attempt against the same deployment.
- Fallback means the next deployment in an alias route.
- Authentication and malformed-request errors are never retried or routed to a
  fallback.
- Throttling, connection errors, pre-stream timeouts, and configured upstream
  5xx errors may fall back.
- Once any response event has been sent downstream, retry and fallback stop.
- Locality policy is evaluated before routing. `local_only` and `lan_only`
  requests fail closed if no eligible deployment is healthy.

Backoff must respect the downstream deadline. Each attempt receives only the
remaining request budget.

### Idempotency

Retries can duplicate provider-side work. The gateway forwards an idempotency
key where supported and keeps automatic retries conservative. A request that
has started streaming is never repeated automatically.

### Parallel and race execution

Parallel execution creates one parent request and one attempt branch per
selected model. Each branch applies its own route and fallback rules. Race mode
selects the first successful branch, signals cancellation to the others, and
records whether each losing branch was cancelled or completed despite
cancellation.

## Telemetry and accounting

The authoritative ledger design, including fact sources, cost journal,
reconciliation, retention, and dashboard projections, is defined in
[`ledger.md`](ledger.md).

Provider-reported token values are authoritative for billing reports. Estimated
values are useful for activity reports but must not be silently mixed with
reported values. Every token count has a source:

```text
provider_reported | locally_estimated | unavailable
```

Pricing is versioned with effective dates. The attempt stores the pricing
version used at calculation time so historical totals do not change when the
catalog is updated.

Local runtime measurements are stored on attempts separately from network
latency and cloud cost:

```text
locality, queue_duration_ms, load_duration_ms,
prompt_eval_tokens_per_second, generation_tokens_per_second,
runtime_memory_bytes, warm_state
```

Adapters populate only values reported or directly measured. Local inference
has zero provider-billed cost; optional electricity or hardware estimates use a
separate cost category and never appear as cloud inference spend.

Suggested normalized error categories:

```text
authentication, permission, invalid_request, unsupported_feature,
rate_limit, timeout, connection, upstream_5xx, cancelled, internal
```

Content logging is separate from telemetry. Telemetry must function with no
prompt or response body stored.

## Secret management

- Generate the database encryption key during bootstrap or obtain it from an
  environment variable/OS keychain.
- Use authenticated encryption such as AES-256-GCM with a fresh nonce per
  provider secret.
- Never store the master key beside the SQLite database in a default backup.
- Decrypt a provider key only immediately before use and avoid including it in
  structured logs or error values.
- Hash virtual keys with a password-hashing or keyed-hash construction suitable
  for high-entropy random secrets.

## Process and deployment model

The personal edition is one Node.js process:

```text
CLOSEROUTER_HOST=127.0.0.1
CLOSEROUTER_PORT=8787
CLOSEROUTER_DATABASE=~/.local/share/closerouter/closerouter.db
pnpm start
```

React assets are served from the built web bundle by the same process. SQLite
uses WAL mode and a short busy timeout. The gateway can later support Postgres
behind repository interfaces, but the MVP does not introduce a second required
service.

## Important invariants

- No request crosses a provider boundary after streaming begins.
- A client-visible model always resolves to an enabled, capability-compatible
  deployment before an upstream call starts.
- A route with a restrictive locality policy never selects a less-private
  target, even during retries or fallback.
- Every upstream attempt belongs to exactly one downstream request.
- Cost is attached to attempts, never inferred only from successful requests.
- Raw virtual keys, provider secrets, authorization headers, prompts, and model
  responses never enter default logs.
- Control-plane credentials cannot be used as implicit provider credentials.
