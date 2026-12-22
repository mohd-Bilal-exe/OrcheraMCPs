# ADR-010 Tool deployment storage

Status: Accepted for the initial MVP-09 storage and MVP-10 approval API slices.

PostgreSQL stores a short-lived approval bound to the project, capability, current saved revision, reviewed tool name, and dashboard owner. The control plane accepts approval and activation in separate session-protected requests. Activation requires the same owner and a current revision and alias. An approval expires after 15 minutes. Creating the published record consumes it.

Activation copies a versioned external-tool artifact from the immutable capability revision and tool pin. It stores a credential reference and the approved alias. It writes the artifact, active pointer, and audit event in one transaction. Active aliases are unique within a project. A project row lock and the expected active deployment ID serialize first publication, replacement, and rollback. Rollback can select a previously published artifact of the same capability. Archived capabilities are excluded from active resolution. An execution caller must authorize the project and tool before resolving an artifact. Callers holding an expected artifact ID can require that version to still be active.

Studio reads owner-scoped deployment metadata and history without the artifact payload. It exposes approval and activation as separate actions and resumes an unexpired, unused approval for the current draft after a reload. Activation and rollback submit the active deployment ID that the owner saw. A conflict refreshes the overview and requires the owner to choose the action again.

The execution-plane resource-token gate and fresh connector authorization were added in [ADR-011](ADR-011-project-mcp-resource-authorization.md).

Graph publication uses the same approval and activation records. An owner can approve a saved revision after the compiler validates it. Activation recompiles that immutable revision under the capability lock and stores the compiled graph and its MCP schemas in the artifact. The execution plane runs the stored graph through the bounded runtime. The artifact format adds a graph type alongside the existing direct type and uses the same storage schema. The first graph publication slice covers built-in operations without outbound calls. Publishing connector graphs requires separate runtime authorization for their outbound dependencies. Live OAuth verification remains open. [ADR-012](ADR-012-immutable-artifact-cache.md) describes immutable artifact retrieval.

## What changed

The existing approval and activation flow will govern Resend publication. Its exact approved artifact will also carry a fixed sender, recipient allowlist, and scoped credential reference. See [ADR-015](ADR-015-published-resend-capability.md).

The same flow now supports operator-approved credential-free HTTPS GET with live destination checks. See [ADR-017](ADR-017-parameterized-public-https.md).
