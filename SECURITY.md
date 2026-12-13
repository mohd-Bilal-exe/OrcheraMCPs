# Security

Use GitHub's private vulnerability reporting form to report an issue. Include the affected commit or version, impact, and enough detail for the maintainers to reproduce the issue. Omit credentials and personal data.

[Report a vulnerability privately](https://github.com/mohd-Bilal-exe/OrcheraMCPs/security/advisories/new)

Orchera is in early development. The repository has no supported production release yet.

The isolated Docker authentication package is for evaluating Studio and MCP with synthetic accounts and disposable data. It creates a first administrator through the operator terminal and keeps public signup and DCR disabled. Installation secrets and database state live in separate volumes. Use only an HTTPS origin you control for remote checks. Keep authorization URLs, query strings, and credentials out of proxy logs. [Docker operator guide](docs/guides/SELF_HOSTED_AUTH.md) · [Authentication boundaries](docs/architecture/AUTHENTICATION.md)

## Engineering requirements

- Authoring and invocation enforce project membership or resource-specific token audience, scope, tenant ownership, and tool permissions. Revocation applies to existing deployments.
- Publication requires human approval bound to the exact draft revision. Keep credentials encrypted with AES-256-GCM and managed keys. Artifacts contain credential references. Redact sensitive data from traces and logs.
- Treat external MCP descriptions and results as untrusted data. Validate outbound destinations, DNS resolution, and redirects. Require CSRF protection and appropriate CORS and origin checks where applicable.
- Enforce input and output sizes, deadlines, bounded concurrency, rate limits, restricted expressions, safe uploads, and least-privilege database access. Use parameterized SQL and restrict MongoDB operations.
- Test tenant isolation, secret redaction, approval and revocation, outbound policy, and side-effect retry behavior as those features land. Preserve security audit events.

The [master specification](docs/specifications/GREENFIELD_MASTER_PROMPT.md) details the full controls in §§ 29–31 and 38. See [implementation status](docs/IMPLEMENTATION_STATUS.md) for current verification.

## Published Resend boundary

The execution plane checks the resource token and current membership. Each Resend send also needs a current PostgreSQL capability grant, the active approved revision, and a vault credential for the fixed destination. Provider keys, email addresses, message content and raw provider responses stay out of invocation logs. Local tests verified credential and grant revocation against warm caches.

Management MCP verifies its own audience and scope, an explicit project grant, and live membership. It runs deterministic drafts and returns short-lived redacted traces. It can submit a review request. Production approval and activation require a project owner session.

The planes suppress automatic request logging for MCP and protected-resource metadata URLs. The control plane also suppresses dashboard auth URLs. This keeps query strings off those request logs, including rejected requests. Configure the same restriction in the public reverse proxy.

## What changed

Published Resend enforces the exact revision's send policy and live grants and credential checks. Management MCP routes agent requests through the owner review boundary. See [ADR-015](docs/decisions/ADR-015-published-resend-capability.md) and the [management setup](docs/guides/LOCAL_DEVELOPMENT.md#management-mcp).
