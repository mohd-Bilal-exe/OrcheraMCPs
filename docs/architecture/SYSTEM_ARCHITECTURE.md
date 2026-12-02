# System architecture

Orchera sits between compatible agent harnesses and external services. Studio authors capabilities on the control plane. Planned management clients will use the same authoring boundary. The execution plane serves approved immutable graphs and direct tool mappings over MCP. The Next.js application and two independently runnable Fastify processes share TypeScript contracts. The standalone echo proof provides separate transport evidence.

```mermaid
flowchart LR
  Author --> Studio[Next.js Studio]
  Studio --> Control[Fastify control plane]
  Harness[Compatible agent harness] -->|MCP| Execution[Fastify execution plane]
  Control --> Compiler[Graph compiler]
  Control --> PostgreSQL[(PostgreSQL drafts and active deployments)]
  Compiler --> PostgreSQL
  Execution --> PostgreSQL
  Execution --> Redis[(Optional immutable payload cache)]
  Execution --> Graph[Bounded graph runtime]
  Execution --> Direct[Direct MCP forwarding]
  Direct --> Upstream[Approved upstream tools]
  Graph -. Planned Resend authorization .-> Services[External services]
```

The control plane checks project membership for authoring and binds approval to the exact saved revision. The execution plane verifies resource tokens, membership, and capability grants before resolving active versions in PostgreSQL. Workers cache immutable payloads in memory and optionally Redis. Studio visibility metadata stays outside compiled execution. Published Resend is the first planned outbound graph connector and requires a scoped runtime credential and send-policy check. See the [master specification](../specifications/GREENFIELD_MASTER_PROMPT.md) for requirements and [implementation status](../IMPLEMENTATION_STATUS.md) for verified behavior.

## What changed

Graph execution and direct tool forwarding are two ways to serve a capability through the same project endpoint. The planned Resend path adds narrowly authorized outbound graph execution. See [ADR-013](../decisions/ADR-013-capability-first-architecture.md) and [ADR-015](../decisions/ADR-015-published-resend-capability.md).
