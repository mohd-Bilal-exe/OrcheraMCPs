# ADR-012 Immutable artifact cache

Status: Accepted for the MVP-09 execution artifact read path.

The execution plane checks resource authorization and current membership before resolving the grant-filtered active deployments in PostgreSQL. The resulting payload lookup is keyed by project, capability, deployment ID, cache format version, and the SHA-256 digest of the UTF-8 PostgreSQL JSON text. Each request captures one active deployment version per tool. It can retrieve that version even if a newer version becomes active while the request runs.

Workers keep the 32 most recently used artifacts in memory. With `REDIS_URL` configured, they use Redis as a shared second layer with five-minute expiration. Both cache layers admit artifacts up to 256 KiB of serialized JSON. A Redis hit must match the digest obtained from PostgreSQL. Redis errors and misses fall back to a batched query for the exact immutable versions. A worker can serve larger artifacts straight from PostgreSQL. PostgreSQL failures propagate even when a cache is warm.

Publication and rollback keep their existing PostgreSQL transaction. Cache fills are idempotent and happen on reads, so publication needs no Redis write or notification. PostgreSQL selects the new head on the next request, and archive and grant checks apply before any cached payload is used. Connector and credential authorization remain live. This slice caches immutable payloads. Broader cached active heads and cross-worker invalidation signals remain outside this slice.

## What changed

The next benchmarks measure cold and warm execution overhead, active-version digest work, and discovery pagination. Any optimization must preserve authorization and current version selection in PostgreSQL. See the [implementation plan](../IMPLEMENTATION_PLAN.md).
