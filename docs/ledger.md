# Personal AI ledger

## Purpose

The CloseRouter ledger is an append-oriented, locally owned record of AI usage.
It must explain what happened to every request, where it ran, how much work it
performed, what it cost, and how reliable and fast it was.

It is not merely a dashboard cache. Dashboards, budgets, exports, alerts, and
future routing recommendations are projections derived from ledger records.

## Accounting unit

One client request is not always one provider call. Retry, fallback, parallel,
and race execution may create several upstream attempts. The ledger therefore
uses this hierarchy:

```text
session (optional user workflow)
  -> request (one downstream API call)
       -> branch (one requested model in compare/race mode)
            -> attempt (one actual upstream invocation)
                 -> usage facts
                 -> cost facts
                 -> performance facts
                 -> routing events
```

Ordinary calls have one implicit branch. Costs and provider usage attach to
attempts, because failed and cancelled attempts may still consume resources.

## Identity and attribution

Every record carries stable identifiers where applicable:

```text
request_id
session_id
branch_id
attempt_id
virtual_key_id
client_id
project_id
provider_account_id
deployment_id
requested_model
resolved_model
alias_id
```

Attribution can be supplied without storing prompt content:

```http
X-CloseRouter-Client: codex
X-CloseRouter-Project: closerouter
X-CloseRouter-Session: session_...
X-CloseRouter-Tags: environment=dev,task=coding
```

Virtual keys may have default client/project labels. Explicit allowed headers
override defaults. Tags have configurable length and cardinality limits to keep
the ledger usable.

## Ledger facts

### Request facts

```text
received_at, completed_at, endpoint, stream, status,
requested_model, resolved_alias, routing_policy,
input_modality, output_modality, tool_count,
response_status, normalized_error, cancellation_source
```

No prompt, response, tool argument, or attachment body is required for these
facts. Content logging is a separate opt-in subsystem with its own retention.

### Attempt facts

```text
attempt_number, provider_account, upstream_model,
locality, start_reason, retry_reason, fallback_reason,
started_at, response_started_at, completed_at,
upstream_status, outcome, cancellation_observed
```

`start_reason` distinguishes primary routing, retry, fallback, parallel branch,
and race branch. This makes the cost of resilience visible.

### Token and unit facts

Token dimensions are stored separately instead of only as a total:

```text
input_tokens
output_tokens
reasoning_tokens
cache_read_tokens
cache_write_tokens
audio_input_tokens
audio_output_tokens
image_input_units
embedding_input_tokens
```

Every numeric usage fact has:

```text
value
source: provider_reported | runtime_reported | locally_estimated | unavailable
estimator_id
observed_at
```

The same fact may later receive a more authoritative correction. Corrections
append a replacement record referencing the original; historical values are
not silently overwritten.

### Cost facts

Costs use an immutable journal rather than one mutable `cost` column:

```text
provider_inference_input
provider_inference_output
provider_cache_read
provider_cache_write
provider_reasoning
provider_fixed_request
router_fee
local_electricity_estimate
local_hardware_estimate
manual_adjustment
```

Each entry contains:

```text
amount_decimal, currency, quantity, unit,
rate_decimal, pricing_rule_id, effective_at,
source, confidence, attempt_id
```

Money uses decimal or integer micros, never binary floating point. Cloud billed
cost, estimated cost, and optional local operating cost are always separate
subtotals.

### Performance facts

Common:

```text
queue_ms
connection_ms
time_to_first_byte_ms
time_to_first_token_ms
total_duration_ms
output_tokens_per_second
```

Local-runtime extensions:

```text
model_load_ms
prompt_eval_ms
generation_ms
prompt_tokens_per_second
generation_tokens_per_second
warm_state
runtime_memory_bytes
device_name
```

Network, queue, load, prompt evaluation, and generation time remain separate so
the user can understand why a call was slow.

### Routing event facts

Routing is recorded as an ordered event stream:

```text
catalog_resolved
capability_rejected
locality_rejected
budget_rejected
target_selected
attempt_started
retry_scheduled
fallback_selected
stream_committed
branch_cancelled
request_completed
```

Each event includes a machine-readable reason code and safe metadata. This
supports a request detail view that explains the router's decision without
showing chain-of-thought or prompt content.

## Reconciliation

The ledger must make uncertainty visible.

For each period and provider, show:

```text
reported usage
estimated-only usage
unpriced usage
provider-billed cost if imported
CloseRouter-calculated cost
difference
```

Provider invoices or usage exports may be imported later as settlement records.
Settlement records never mutate request facts; they create reconciliation
entries linked by provider, account, model, and billing period.

Important causes of differences include delayed provider reporting, failed
attempts, rounding, minimum charges, cached-token pricing, currency conversion,
and pricing changes.

## Dashboard views

### Overview

- requests, success rate, tokens, cloud cost, local usage share;
- daily/weekly/monthly comparison;
- reported versus estimated coverage;
- top projects, clients, aliases, models, and providers.

### Request explorer

- filter by date, project, client, key, provider, model, locality, status, tag;
- view request -> branch -> attempt timeline;
- show routing decisions, retries, fallback, usage, cost, and latency breakdown;
- content remains absent unless separately logged.

### Model scorecard

- success and fallback rates;
- p50/p90/p99 TTFT and total latency;
- generation throughput;
- cost per request, output token, and successful request;
- local cold-start and warm-start behavior;
- usage volume so small samples are obvious.

### Cost and budget

- cloud billed/estimated/local estimated subtotals;
- burn rate and projected period total;
- budget by virtual key, project, provider, model, or alias;
- budget blocks and near-limit events;
- reconciliation differences.

### Local versus cloud

- percentage of requests and tokens completed locally;
- estimated cloud spend avoided, clearly labeled as counterfactual;
- local availability, load time, and throughput;
- privacy-policy blocks and prevented cloud fallbacks.

## Retention and privacy

Recommended default retention:

```text
request/attempt metadata       unlimited until user changes it
hourly/daily aggregates        unlimited
high-cardinality safe tags     90 days
prompt/response content        disabled
debug upstream metadata        7 days, disabled by default
```

Compaction may remove old high-resolution performance events only after durable
daily aggregates are written and verified. Cost journal and reconciliation
entries are never compacted without an explicit user action.

Exports support JSON Lines for lossless backup and CSV for analysis. Exported
metadata excludes credentials and content by construction.

## Storage model

Suggested tables:

```text
ledger_requests
ledger_branches
ledger_attempts
ledger_usage_facts
ledger_cost_entries
ledger_performance_facts
ledger_routing_events
ledger_reconciliations
ledger_daily_rollups
projects
clients
tags
```

Rows are append-oriented. Mutable operational status may exist for fast reads,
but completion writes a terminal event and facts used for accounting. Database
migrations preserve old records and pricing references.

## Ledger invariants

1. Every upstream attempt belongs to one branch and one request.
2. Every cost entry belongs to an attempt or an explicit reconciliation.
3. Failed and cancelled attempts remain visible.
4. Reported and estimated usage never merge without source labels.
5. Pricing changes do not rewrite historical cost.
6. Local operating estimates never appear as provider charges.
7. Content logging can be disabled without reducing accounting correctness.
8. Aggregate totals must reconcile to underlying immutable facts for the same
   filters and time range.
9. Corrections are append-only and reference the superseded fact.
10. Deleting credentials never deletes historical attribution.

## MVP versus later work

MVP ledger:

- request, attempt, token, cost, latency, routing reason;
- client/project attribution;
- reported versus estimated sources;
- daily rollups and request explorer;
- JSONL/CSV export.

Later:

- provider invoice and usage-export reconciliation;
- counterfactual local savings;
- anomaly detection and budget forecasting;
- personal model recommendations based on minimum sample sizes;
- optional energy and hardware-cost modeling.
