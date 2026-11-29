# ADR-003 MCP transport proof

Status: Accepted for the local compatibility proof. Auth0 is verified for the hosted echo proof with a predefined ChatGPT OAuth client. Production provider selection is deferred.

Use the official SDK server and client packages at 2.4.0 and Node adapter at 2.1.2. The SDK provides modern, request-scoped Streamable HTTP and compatibility with 2025-era clients. An isolated Node HTTP entry keeps the demonstration outside both product planes. A single localhost endpoint supports HTTP client verification without introducing deployment or tenant state.

Using the legacy v1 package would simplify older client examples and require separate work for the current protocol. The split v2 packages give the proof a direct migration path to the runtime transport. The SDK owns protocol parsing. Orchera applies endpoint, Host, Origin and body-size boundaries.

[Upstream HTTP serving guidance](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/serving/http.md)
