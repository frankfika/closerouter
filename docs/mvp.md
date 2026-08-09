# CloseRouter MVP

## Goal

Deliver a local OpenRouter: one OpenAI-compatible URL and one CloseRouter key in
front of multiple providers. The service owns upstream credentials, fetches and
publishes a unified model catalog, routes by the requested model, and provides
consolidated usage reporting.

## Personas and jobs

The initial persona is one technical user with several provider API keys and a
mixture of OpenAI-compatible clients, scripts, and local models.

The core jobs are:

- configure each upstream account once;
- point every OpenAI-compatible client at the same URL and local key once;
- fetch available models from every configured provider into one catalog;
- change models and fallback rules centrally;
- compare several models when explicitly requested;
- understand total activity, tokens, cost, reliability, and latency.

## Functional requirements

### Provider management

- Create, update, disable, and delete provider accounts.
- Support a built-in base URL or a user-supplied base URL.
- Encrypt upstream credentials at rest.
- Test credentials without persisting request content.
- Fetch models when the provider supports discovery; allow manual models when
  it does not.
- A provider account combines a provider type and a credential. Multiple
  accounts for the same provider are allowed.
- Provider accounts have a locality classification: `same_host`, `private_lan`,
  or `public_cloud`. Local runtimes may have no credential.

### Model discovery and catalog

- Refresh one provider or all providers on demand, and periodically when
  automatic refresh is enabled.
- Store the provider's upstream model ID unchanged alongside a globally unique
  public ID such as `anthropic-main/claude-sonnet`.
- Record `last_seen_at`, discovery source, capabilities, and whether a model is
  currently available.
- Never silently delete a model that disappears from a provider response. Mark
  it unavailable so aliases, history, and diagnostics remain intelligible.
- `GET /v1/models` returns the union of available discovered models, manually
  configured models, and enabled aliases allowed by the caller's virtual key.
- A model refresh failure must preserve the last successful catalog and expose
  its staleness in the control plane.

### Local runtimes

- Support Ollama as a first-class adapter, including model discovery and
  runtime usage metrics.
- Connect LM Studio, vLLM, LocalAI, and similar runtimes through the generic
  OpenAI-compatible adapter.
- Allow loopback and private-LAN base URLs without requiring an upstream API
  key when the runtime does not use authentication.
- Health-check local deployments and expose loaded, cold, unavailable, or
  unknown state when the runtime provides it.
- Track prompt evaluation rate, generation rate, queue time, and load time when
  available; missing values remain null rather than estimated.
- Continue serving local models and recording usage while offline.

### Downstream authentication

- Create and revoke CloseRouter virtual keys.
- Display a key only once when created; store only its hash.
- Associate an optional label, expiration time, budget, and allowed model list.
- Use a separate administrator credential for control-plane operations.

### Unified downstream API

MVP downstream endpoints:

- `GET /v1/models`
- `POST /v1/chat/completions`
- `POST /v1/responses`
- `POST /v1/embeddings`

Every downstream endpoint is OpenAI-compatible. MVP protocol behavior:

- non-streaming and SSE streaming;
- text input/output;
- tool definitions, tool calls, and tool results;
- common sampling and token-limit parameters;
- request cancellation propagated upstream;
- unknown safe fields passed through when the upstream is also
  OpenAI-compatible;
- provider-native adapters translate the unified request and reject unsupported
  features clearly rather than silently discarding them.

Image input, prompt caching, and reasoning fields are compatibility targets for
the first stable release but are not required for the first vertical slice.

### Model catalog and routing

- Physical model IDs use `<provider-account>/<upstream-model>` semantics. A
  short provider slug may be used only when it uniquely identifies an account.
- A model alias resolves to one primary deployment and zero or more fallbacks.
- Retry the same deployment only for transient failures and only when it is
  safe to do so.
- Move to the next fallback for connection failures, timeouts before response
  start, throttling, and configured 5xx responses.
- Do not fall back after response streaming has begun; return the stream error
  so the client never receives a response stitched from different models.
- Record every attempted deployment, not only the final one.
- The default router is deterministic. Cost- or latency-aware balancing is a
  later opt-in policy.
- Route targets carry locality constraints. A `local_only` or `lan_only` route
  fails closed and can never fall back to a public-cloud target.

### Multi-model execution

Multi-model behavior is an explicit CloseRouter extension, not a change to the
standard OpenAI-compatible response format.

MVP modes:

- `parallel`: wait for all selected models and return an independently labeled
  result for each;
- `race`: return the first successful result and cancel unfinished requests.

A later `judge` mode may ask a selected model to synthesize several responses.
It is excluded from MVP because it adds cost, latency, and evaluation policy.

### Usage and activity

Detailed ledger semantics and the MVP/later boundary are defined in
[`ledger.md`](ledger.md).

Record the following for every request and upstream attempt:

- request ID, virtual key, client tag, endpoint, and timestamps;
- requested model, resolved alias, provider account, and upstream model;
- status, normalized error category, retry/fallback position;
- input, output, cached, and reasoning tokens where available;
- whether each token count is provider-reported or estimated;
- time to first byte/token and total duration;
- estimated input/output/total cost and pricing-version identifier;
- stream and cancellation state;
- locality, local load time, prompt tokens/second, and generation tokens/second
  when reported by a local runtime.

Dashboard views:

- activity and token trends by day/week/month;
- cost and requests by provider, model, alias, and virtual key;
- cloud versus local usage and local performance trends;
- success rate, error categories, fallback rate, TTFT, and total latency;
- recent requests showing metadata only by default.

### Single output contract

- The only client-facing connection values are one base URL and one
  CloseRouter virtual key.
- Models are selected from `GET /v1/models` and passed in the standard `model`
  request field.
- Adding, removing, or rotating an upstream provider must not change the
  downstream URL or key.
- CloseRouter does not manage or switch client configuration files.

## Security and privacy acceptance criteria

- Bind to `127.0.0.1` by default.
- Refuse non-loopback binding without an explicit configuration flag.
- Encrypt provider secrets with a master key that is not stored in SQLite.
- Redact authorization headers and known credential fields from all logs.
- Store prompt and response content only when content logging is explicitly
  enabled; the default database schema must work without content columns.
- Apply request body limits, upstream timeouts, and concurrency limits.
- Separate data-plane virtual keys from administrator authentication.
- Provide a documented key-rotation and database-backup procedure before the
  first stable release.

## Delivery slices

### Slice 1: useful proxy

- Go service and configuration loading
- SQLite migrations
- administrator bootstrap
- provider account CRUD and connection test
- Ollama and generic local-runtime discovery
- virtual key creation and revocation
- provider model fetch and unified `GET /v1/models`
- OpenAI-compatible non-streaming and streaming proxy
- request/token/latency persistence

### Slice 2: stable router

- model catalog and aliases
- deterministic fallback
- Anthropic upstream adapter behind the OpenAI-compatible endpoint
- tool-call compatibility tests
- initial dashboard

### Slice 3: personal control plane

- budgets and filters
- pricing catalog and estimated cost
- import/export of encrypted configuration

### Slice 4: multi-model workflows

- parallel comparison API and UI
- race mode and cancellation
- comparison history using metadata by default

## MVP completion evidence

The MVP is complete only when automated or reproducible checks prove all of the
following:

1. Two independently configured upstream providers can be fetched, listed by
   `GET /v1/models`, and called through one URL and one CloseRouter virtual key.
2. Changing the `code` alias changes routing without changing the client.
3. OpenAI-compatible downstream streaming works through both an
   OpenAI-compatible upstream and an Anthropic upstream adapter, including a
   tool-call fixture.
4. A configured transient failure causes a recorded fallback before streaming
   begins.
5. Revoking a virtual key immediately blocks subsequent calls.
6. Provider secrets and raw virtual keys are absent from the SQLite file and
   application logs.
7. The dashboard totals reconcile with stored request attempts for a fixed test
   fixture.
8. A parallel request returns independently attributable results from at least
   two models; a race request cancels the loser.
9. Adding or rotating an upstream provider does not require changing the
   downstream URL or virtual key.
10. Default installation is unreachable from another host on the LAN.
11. An Ollama model and a cloud model appear in the same `/v1/models` response
    and can both be called with the same URL and virtual key.
12. A `local_only` alias never contacts a configured cloud provider, including
    when the local runtime is unavailable.
13. The dashboard distinguishes provider-reported, locally estimated, and
    unavailable token counts, and separates cloud cost from optional local cost.
