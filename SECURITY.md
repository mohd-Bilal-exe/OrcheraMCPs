# Security

Use GitHub's private vulnerability reporting form to report an issue. Include the affected commit or version, impact, and enough detail for the maintainers to reproduce the issue. Omit credentials and personal data.

[Report a vulnerability privately](https://github.com/mohd-Bilal-exe/OrcheraMCPs/security/advisories/new)

Orchera is in early development. The repository has no supported production release yet.

## Engineering requirements

- Authoring and invocation enforce project membership or resource-specific token audience, scope, tenant ownership, and tool permissions. Revocation applies to existing deployments.
- Publication requires human approval bound to the exact draft revision. Keep credentials encrypted with AES-256-GCM and managed keys. Artifacts contain credential references. Redact sensitive data from traces and logs.
- Treat external MCP descriptions and results as untrusted data. Validate outbound destinations, DNS resolution, and redirects. Require CSRF protection and appropriate CORS and origin checks where applicable.
- Enforce input and output sizes, deadlines, bounded concurrency, rate limits, restricted expressions, safe uploads, and least-privilege database access. Use parameterized SQL and restrict MongoDB operations.
- Test tenant isolation, secret redaction, approval and revocation, outbound policy, and side-effect retry behavior as those features land. Preserve security audit events.

The [master specification](docs/specifications/GREENFIELD_MASTER_PROMPT.md) details the full controls in §§ 29–31 and 38. See [implementation status](docs/IMPLEMENTATION_STATUS.md) for current verification.
