# HTTP API proposal

This document defines the intended public shape, not a frozen versioned
specification. Native OpenAI and Anthropic request schemas should be tested
against recorded compatibility fixtures rather than copied and allowed to
drift in this repository.

## Authentication

Data-plane calls accept:

```http
Authorization: Bearer cr_live_...
```

Administrator routes use a separate administrator session or token.

Optional client attribution:

```http
X-CloseRouter-Client: claude-code
X-CloseRouter-Request-ID: caller-generated-id
```

The gateway returns its request ID in `X-CloseRouter-Request-ID`.

## Compatible endpoints

```http
GET  /v1/models
POST /v1/chat/completions
POST /v1/responses
POST /v1/embeddings
```

The `model` may be a physical deployment ID or alias. Response bodies and SSE
events follow the requested OpenAI endpoint. Router metadata is returned in
headers so ordinary SDKs can ignore it:

```http
X-CloseRouter-Resolved-Model: anthropic-main/claude-sonnet
X-CloseRouter-Attempts: 2
```

## Model list

`GET /v1/models` is the client-facing union of models fetched from all enabled
providers, manual models, and aliases visible to the calling virtual key.
CloseRouter-specific metadata lives under an extension object:

```json
{
  "object": "list",
  "data": [
    {
      "id": "code",
      "object": "model",
      "owned_by": "closerouter",
      "closerouter": {
        "kind": "alias",
        "capabilities": ["text", "streaming", "tools"],
        "available": true,
        "locality": "same_host"
      }
    }
  ]
}
```

## Multi-model comparison

```http
POST /v1/router/compare
```

Request:

```json
{
  "mode": "parallel",
  "protocol": "openai-chat",
  "models": [
    "anthropic-main/claude-sonnet",
    "openai-main/gpt-5",
    "google-main/gemini-pro"
  ],
  "request": {
    "messages": [
      {"role": "user", "content": "Review this design."}
    ],
    "temperature": 0.2
  }
}
```

Non-streaming parallel response:

```json
{
  "id": "cmp_...",
  "mode": "parallel",
  "results": [
    {
      "requested_model": "anthropic-main/claude-sonnet",
      "resolved_model": "anthropic-main/claude-sonnet",
      "status": "succeeded",
      "response": {},
      "usage": {},
      "latency_ms": 1200
    },
    {
      "requested_model": "openai-main/gpt-5",
      "resolved_model": "openai-main/gpt-5",
      "status": "failed",
      "error": {"category": "rate_limit", "message": "..."}
    }
  ]
}
```

For `race`, the response includes `winner` and the recorded state of every
branch. Streaming comparison uses CloseRouter-namespaced SSE events with a
branch ID; it does not pretend to be an OpenAI or Anthropic stream.

## Error envelope

All data-plane endpoints return an OpenAI-shaped error with a CloseRouter
request ID and stable normalized category.

Errors must distinguish:

- invalid downstream authentication;
- unknown or forbidden model;
- no capability-compatible deployment;
- unsupported protocol translation;
- upstream rejection or unavailability;
- local budget, timeout, or concurrency rejection.

## Control-plane outline

The dashboard uses administrator-only `/admin/v1` routes:

```text
/admin/v1/providers
/admin/v1/providers/{id}/refresh-models
/admin/v1/models/refresh
/admin/v1/deployments
/admin/v1/aliases
/admin/v1/virtual-keys
/admin/v1/pricing
/admin/v1/usage/summary
/admin/v1/usage/monthly?month=YYYY-MM
/admin/v1/usage/local-performance
/admin/v1/requests
```

Provider secret values are write-only. Read responses expose only whether a
credential exists and a safe fingerprint such as its last four characters.

Monthly usage is calculated in the server's local timezone and returns totals
plus breakdowns by provider account, CloseRouter virtual key, model, client,
project, and local calendar day. Input, output, reasoning, cache-read, and
cache-write tokens remain separate. Retry and fallback attempts are included
because they may consume upstream quota even when the downstream request fails.
