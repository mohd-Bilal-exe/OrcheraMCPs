# ADR-003 MCP transport proof

Status: Accepted for the local compatibility proof. Auth0 is verified for the hosted echo proof with a predefined ChatGPT OAuth client. Production provider selection is deferred.

Use the official SDK server and client packages at 2.4.0 and Node adapter at 2.1.2. The SDK provides modern, request-scoped Streamable HTTP and compatibility with 2025-era clients. An isolated Node HTTP entry keeps the demonstration outside both product planes. A single localhost endpoint supports HTTP client verification without introducing deployment or tenant state.

Using the legacy v1 package would simplify older client examples and require separate work for the current protocol. The split v2 packages give the proof a direct migration path to the runtime transport. The SDK owns protocol parsing. Orchera applies endpoint, Host, Origin and body-size boundaries.

[Upstream HTTP serving guidance](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/serving/http.md)

## What changed

The echo proof remains a transport and authorization baseline. MCP now serves as the primary interoperability boundary for capabilities across compatible harnesses. See [ADR-013](ADR-013-capability-first-architecture.md).

The later Docker rehearsal reuses the same SDK and transport for published project and profile capabilities under Better Auth. This ADR records the echo proof. Current OAuth and client verification is tracked in [ADR-016](ADR-016-self-hosted-authentication.md) and the [compatibility matrix](../guides/SELF_HOSTED_AUTH.md#client-compatibility).
