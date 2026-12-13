# System architecture

Orchera sits between compatible agent harnesses and external services. Studio and the separately authorized management MCP surface share the authoring boundary. Project owners approve and activate drafts in Studio. The execution plane serves immutable approved graphs and direct tool mappings over MCP. The Next.js application and the independently runnable Fastify processes share TypeScript contracts. The standalone echo proof provides separate transport evidence.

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
  Graph -->|Scoped Resend send policy| Services[External services]
```

The control plane checks project membership for authoring and binds approval to the exact saved revision. The execution plane checks resource tokens, membership, and capability grants before resolving active versions in PostgreSQL. Workers cache immutable payloads in memory and optionally Redis. Studio visibility metadata stays outside compiled execution. The local published Resend path requires an authorized runtime credential and send policy. Live Resend verification remains open. [Implementation status](../IMPLEMENTATION_STATUS.md)

## What changed

The Docker rehearsal runs the same Studio, authoring, and MCP route registrations behind one Better Auth issuer and uses one PostgreSQL service. Studio and the protected execution, management, and profile paths share the operator’s origin. The diagram describes the logical application boundaries, which also apply to the separate external OIDC processes. [Authentication architecture](AUTHENTICATION.md)
