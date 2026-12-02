# ADR-013 Capability-first architecture

**Status** — Accepted direction. Implementation is tracked separately.

## Decision

Orchera provides reusable, versioned capability contracts across compatible agent harnesses. MCP is the primary interoperability protocol. A project owns capability identities and revisions. Each revision has a public contract, policy requirements, and exactly one implementation kind. The current kinds are a graph and a pinned direct MCP mapping. Add direct HTTP, adapters, and other kinds only with their implementing slices.

Keep the two Fastify planes and the existing compiler and runtime. Authoring, validation, and revision-bound approval belong to the control plane. Active version resolution, authorization, budgets, and execution belong to the execution plane. Share the invocation policy across implementation kinds as the pipeline is consolidated. Retain PostgreSQL as the authority for active versions and access checks. Cache immutable payloads after authorization.

Evolve the planned MCP bundle into a capability profile. Profiles curate governed exposure on the shared execution plane. Deliver static exposure first. Add permission-aware discovery and hybrid exposure through the same invocation checks. Keep discovery restricted to what the principal can access.

## Alternatives and consequences

Forcing every implementation through a graph would add unnecessary authoring and execution work to direct re-export. Creating separate protocol or execution stacks for each harness would duplicate policies. Reusing the existing revision and execution boundaries leaves a smaller initial migration and provides one place to measure runtime overhead.

## What changed

The first-class product unit is the capability. MCP exposes that unit across compatible harnesses, and graphs and pinned mappings each supply an execution implementation. See the [master specification](../specifications/GREENFIELD_MASTER_PROMPT.md).
