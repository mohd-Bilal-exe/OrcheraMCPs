# ADR-007 Draft HTTPS egress

Status: Accepted for MVP-07 saved-draft testing.

Operators allow exact HTTPS method and URL pairs through control-plane configuration. Graph authors choose a static destination on port 443 and can map a text POST body from the graph. Project owners can run saved revisions that contain these nodes. A POST run requires explicit confirmation for that revision. The same invocation makes one request attempt per node and follows zero redirects. A failed attempt may already have changed the external system.

Resolve IPv4 through the system resolver and reject the destination if an answer is nonpublic or in a special-purpose range. Connect to the checked address with TLS certificate verification and the original hostname for server identity. IPv6, redirects, proxies, dynamic URLs, and custom headers are outside this slice. The graph's existing two-second node budget covers lookup, credential resolution, connection and response. Cancelling an invocation stops waiting for DNS and closes an active request. Any pending operating-system DNS work may finish in the background. [IANA IPv4 special-purpose registry](https://www.iana.org/assignments/iana-ipv4-special-registry/iana-ipv4-special-registry.xhtml) · [Node.js HTTPS](https://nodejs.org/api/https.html)

The request and public response bodies have independent 32 KiB caps. Stream the public response into a bounded buffer and expose successful status and UTF-8 body. Discard response headers and error bodies. For vault-backed requests, expose successful status only because an upstream service could reflect or transform the bearer token anywhere in its response. The vault still checks the owner, project, credential and destination origin at resolution. Structured node traces carry node IDs and states. Network failures surface as generic execution errors.

This egress path runs from saved drafts on the control plane. Published invocations and external MCP setup each need their own authorization and egress wiring.

## What changed

Draft HTTPS remains the current general-purpose egress path. The first planned published connector uses the bounded transport and adds fixed-destination, credential, and send-policy checks. See [ADR-015](ADR-015-published-resend-capability.md).

Credential-free GET now has a bounded, parameterized URL and publication path under [ADR-017](ADR-017-parameterized-public-https.md).
