# HireSense AI Lifecycle

Updated: 2026-09-12

This document defines the product-level lifecycle rules for parser, embedding, semantic matching, hybrid matching, and future evidence-generation outputs.

## Ownership

NestJS owns authorization, domain orchestration, transactions, persistence, and product APIs. FastAPI owns document/model-specific computation. PostgreSQL remains the source of truth for durable product and AI-result state.

## Pipeline and model identity

`AiPipelineVersion` remains the primary pipeline/config version anchor. Do not create a parallel version system for each AI feature unless persistence/retrieval requirements justify it.

A model-backed output must be attributable to these fields when applicable:

```text
provider
model
revision
dimension
dtype
configHash
```

`configHash` is the SHA-256 hash of a deterministic canonical representation of the effective configuration. Secret values must never participate in logged/displayed config payloads; configuration identity should use non-secret effective settings only.

When reusable embedding persistence is introduced, an explicit embedding-model/profile entity may complement `AiPipelineVersion`; it must not replace pipeline identity.

## Derived-output identity

A derived output is identified by the source/input version plus the effective pipeline/model configuration.

Conceptually:

```text
sourceType
sourceId
sourceVersion
pipelineCode
pipelineVersion
configHash
modelIdentity?
```

Examples:

- resume parse: `ResumeVersion` + parser pipeline/config;
- embedding: source version/hash + embedding model revision/config/dimension;
- application match: `JobVersion` + selected `ResumeParseRun` + matching pipeline/config + semantic model identity where used.

## Immutability

Completed historical parse and match runs are immutable product history. A newer parser/model/config must create a new derived result rather than mutating the historical result in place.

Existing V1 data remains readable after V2 is introduced.

## Current-result selection

A current pointer may only move after a compatible new result succeeds.

A failed or cancelled replacement attempt must not remove or replace the last successful current result.

When the source version, pipeline, model revision, dimension, or effective config no longer matches the desired active configuration, the older result is stale even if it was successful when created.

## Staleness rules

### Resume parse

A `ResumeParseRun` is stale for current processing when any of these change:

- selected `ResumeVersion`;
- parser pipeline/version;
- parser effective configuration relevant to output semantics.

Old parse runs remain valid historical records.

### Embedding

An embedding is stale when any identity input changes:

- source entity/version;
- source content hash;
- semantic unit/granularity;
- model/provider/revision;
- output dimension;
- normalization behavior;
- effective embedding configuration hash.

Never mix vectors with incompatible dimensions/model semantics in one similarity operation.

### Match result

An application match is stale when any required input changes:

- application snapshot `JobVersion`;
- selected resume/parse-run identity;
- matching pipeline/version;
- component weights/thresholds/config;
- embedding/semantic model identity used by the run.

`Application.currentMatchRunId` must point only to a successful run compatible with the currently selected product policy.

## Reprocessing

Reprocessing is append-first:

1. resolve immutable source versions;
2. create a new run/result identity;
3. process without destroying the previous successful result;
4. persist evidence/components;
5. atomically promote the new successful result to current when appropriate;
6. preserve failures with structured error metadata for diagnostics.

Retries must be idempotent at the product boundary. Background processing introduced later must use durable operation identities rather than relying on queue-message identity alone.

## Run statuses

Shared long-running states:

```text
PENDING
PROCESSING
SUCCEEDED
FAILED
```

Additional states such as `CANCELLED` may be introduced only when cancellation becomes a real product behavior; do not overload `FAILED` with cancellation once cancellation exists.

## Error categories

Product-facing AI infrastructure should normalize failures into stable categories while retaining safe diagnostic detail internally:

```text
INVALID_INPUT
INVALID_RESPONSE
TIMEOUT
UNAVAILABLE
INTERNAL
```

Provider/model-specific error strings are diagnostic metadata, not stable public API contracts.

## Request correlation

NestJS-to-FastAPI requests carry `x-request-id`. When an existing request/correlation ID is available it should be propagated; otherwise the caller generates one. Future worker jobs should carry the same correlation identity into logs and downstream AI requests where practical.

Never place candidate text, CV contents, credentials, tokens, or other PII/secrets in request IDs, config hashes, or correlation metadata.

## Evidence and uncertainty

Source facts, extracted interpretation, semantic similarity, product scoring, and optional generated narrative are separate layers.

AI output used for matching must preserve enough evidence to explain the result. Missing evidence must not be silently converted into certainty that a candidate lacks a skill or qualification.

AI remains decision support only and must not autonomously hire/reject candidates or infer protected attributes for scoring.
