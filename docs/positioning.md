# Product positioning

## Definition

CloseRouter is a self-hosted, local-first BYOK model router. It gives one person
one OpenAI-compatible URL, one local key, a unified cloud-and-local model
catalog, and a private usage ledger.

The product is not valuable merely because it proxies keys. Hosted BYOK routers
already provide unified APIs, provider-key priority, fallback, and usage
analytics. CloseRouter earns its place through ownership and local context.

## Differentiation

### Local and cloud are peers

An Ollama model on the current Mac, a vLLM endpoint on a LAN workstation, and a
commercial cloud model are all deployments in the same catalog. They use the
same request API and can participate in aliases and explicit routing policies.

Local models expose metrics that cloud dashboards generally cannot:

- prompt and generation tokens per second;
- queue time, model-load time, and time to first token;
- warm versus cold invocation;
- runtime-reported memory or device information when available;
- model availability and last health check;
- zero monetary inference cost, with optional electricity estimates kept
  separate from provider-billed cost.

### Privacy is enforceable routing state

Privacy changes routing behavior:

```text
local_only     never contact a non-local endpoint
lan_only       local machine or configured private-network endpoints
prefer_local   try local targets, then explicitly allowed cloud targets
cloud_allowed  no locality restriction
```

An alias marked `local_only` must fail closed when local models are unavailable.
It must never silently fall back to a cloud provider. Every attempt records its
locality classification.

### Personal usage ledger

The gateway owns a durable, exportable record across every provider and local
runtime. It answers questions that separate provider consoles cannot answer:

- Which project, application, or local key generated the activity?
- How much of today's work ran locally versus in the cloud?
- Which alias fell back, and why?
- Which model has the best latency, reliability, and cost for actual usage?
- How many cached, reasoning, input, and output tokens were used?
- Which local model is slow because of loading rather than generation?

Usage metadata stays local by default. The user can export CSV/JSON or back up
SQLite without depending on a hosted account.

### No routing toll or hosted dependency

Cloud inference is billed directly by the user's providers. CloseRouter does
not require router credits and does not take a percentage of BYOK traffic. If
the internet is unavailable, local models and the local usage ledger continue
to work.

### Honest capability and accounting model

The catalog records discovered capabilities and their evidence source. Routing
rejects unsupported operations rather than silently dropping fields.
Provider-reported usage, locally estimated tokens, cloud cost, and optional
local operating-cost estimates remain visibly distinct.

## Primary product loop

```text
Connect provider or local runtime
  -> test connection
  -> fetch models and capabilities
  -> publish unified catalog
  -> call any model through the same URL and key
  -> record request and attempt metrics locally
  -> improve aliases and routing using personal evidence
```

The last step is the compounding value: CloseRouter becomes more useful as it
learns the user's real reliability, latency, locality, and cost history without
collecting prompt content.

## Product principles

1. Local-first means local ownership, not merely a process on localhost.
2. Model selection is explicit and inspectable; no unexplained smart routing.
3. Privacy constraints fail closed.
4. Metrics from different sources are never presented as equally authoritative.
5. Prompt logging is unnecessary for useful operational analytics.
6. The normal client contract remains boring: URL, key, and model.
