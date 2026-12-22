# ADR-017 Parameterized public HTTPS GET capabilities

Status: Accepted by the project owner for the first generic read-only published HTTPS slice.

The per-destination deployment configuration in this initial slice has been superseded for runtime-connected projects by [ADR-018](ADR-018-project-connections-and-agent-publication.md).

An operator approves exact method and canonical URL or template pairs with `HTTPS_REQUEST_TARGETS`. A credential-free GET may use an explicit fixed query string and named placeholders occupying an entire path segment or query value. The shared node contract derives one required string input per placeholder with ID `parameter:<name>`. Values are encoded as URL components and the resolved URL must preserve the fixed approved HTTPS origin. Path separators, dot segments, ambiguous path characters, limits violations and invalid templates fail before network dispatch. The existing bounded public IPv4 lookup, pinned TLS transport, zero-redirect policy, response cap and invocation deadlines apply.

The control plane validates that a published graph contains only an approved credential-free GET for each general HTTPS node, and checks again when compiling the exact approved revision for activation. The execution plane checks the current configured allowlist during discovery and invocation, including after rollback or an artifact cache hit. The normal MCP resource, membership and capability grants apply. Removing an operator target from the service configuration takes effect when that configuration is loaded. HTTPS requests with vault credentials, POST requests, and general external-MCP graph nodes remain draft-only. Mixing generic HTTPS and Resend in a published graph is outside this slice.

Management MCP exposes the supported node catalog, public GET configurations with resolved typed ports, project capabilities and exact saved graph revisions. Its deterministic tests may compare an exact expected output object and report assertion outcome without persisting output values in traces. Agents can submit the passing assertion's trace ID with a review request. The server checks its actor, capability, revision, expiration and assertion outcome. The trace is optional for compatibility and does not replace owner approval. An outbound graph still requires an owner-run test in Studio before the agent can honestly report that the integration works. The human review and activation boundary remains the same.

Use a public, credential-free GET template for the weather example, such as `https://wttr.in/{city}?format=3`. Run deterministic transport fixtures for verification rather than relying on the external provider for the unit suite.

Related decisions: [Draft HTTPS egress](ADR-007-draft-https-egress.md), [Deployment storage](ADR-010-direct-tool-deployment-storage.md), [Published Resend](ADR-015-published-resend-capability.md).
