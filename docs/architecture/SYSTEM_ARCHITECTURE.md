# System architecture

Phase 0 has one Next.js application, two independently runnable Fastify processes, a browser-safe liveness contract and local PostgreSQL and Redis definitions. The Fastify processes currently expose only loopback liveness routes. Neither process connects to the infrastructure as part of liveness.

```mermaid
flowchart LR
  Developer --> Frontend[Next.js app]
  Developer --> Control[Fastify control plane]
  Developer --> Execution[Fastify execution plane]
  Control --> Contracts[Shared TypeScript contracts]
  Execution --> Contracts
  Tests[Integration tests] --> PostgreSQL
  Tests --> Redis
```

The control plane will authorize authoring, revision and deployment operations. The execution plane will verify incoming resource-server tokens, resolve tenant-scoped immutable artifacts, and execute published tools. The compiler will use authoring NodeSpecs and graph instances to produce a versioned artifact consumed by the execution plane. Credential resolution will remain behind a runtime authorization boundary. See the master specification for planned graph, MCP, cache and integration boundaries.
