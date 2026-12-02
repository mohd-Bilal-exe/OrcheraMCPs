# MVP release walkthrough

Record the tested Git revision, date, tool versions, and sanitized HTTP and MCP outcomes in the [evidence log](../../CODEX_EVIDENCE.md). Redact tokens, authorization codes, secrets, provider messages, test email addresses, and any personal data.

## Fresh local setup

1. Install the workspace Node and pnpm versions and start PostgreSQL and Redis. Follow the [local setup guide](LOCAL_DEVELOPMENT.md) for connection settings, migrations, and dashboard identity.
2. Run `pnpm install --frozen-lockfile`, `pnpm evidence:validate`, `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build`. Run `pnpm test:integration` with disposable PostgreSQL and Redis settings.
3. Start Studio and both Fastify processes. Verify liveness responses and verify that an invalid or missing session cannot access private project routes. Record the CI result for the same revision once the branch has CI evidence.

## Authorized HTTPS test deployment

Use the [self-hosting setup](SELF_HOSTING.md) to build, migrate and route the three services behind HTTPS.

1. Use a stable HTTPS Studio origin, a dedicated OAuth test tenant and a separate execution origin or resource. Configure exact resource identifiers and callback URLs. Configure management MCP separately with the management scope and a current project member. Run `node scripts/check-mcp-oauth.mjs <resource-url> <issuer-url> mcp:tools` against the project execution resource before authorizing ChatGPT. See the [OAuth verification checks](../architecture/MCP_ARCHITECTURE.md#mvp-05-live-verification).
2. Use a dedicated test project and an approved read-only external MCP tool. Store any upstream credential in the project vault. If the walkthrough includes Resend, use a sending-only credential scoped to the verified sender and a designated test recipient.
3. Create a capability in Studio and configure an addition graph. Save it, reload, and test with `{"left":4,"right":2}`. Confirm `{"sum":6}`. In **External MCP tools**, discover an approved tool, inspect its schemas, confirm a test, and pin it. Create a direct re-export from that pin and test its saved revision. Reuse the same pin in an **External MCP Tool** node and test the composed draft. For Resend, review the allowlist, confirm a saved test, and record provider acceptance without recording the recipient or message.
4. Use the management endpoint to create and save a draft, validate it, run a deterministic test, inspect a trace, and request a review. Use a distinct bearer token for project execution. Confirm the management token cannot approve or publish, and that an owner in Studio can review the exact requested revision.
5. In Studio, approve and activate the reviewed capabilities. If testing Resend, use **Resend invocation access** in the deployment section to grant the test caller access. Connect the protected project resource to ChatGPT using the authorized test workspace. Record discovery and successful invocation of the expected tool names and schemas. If testing Resend, revoke the caller's grant and verify the next call is denied. Publish a changed test revision, verify its output, then roll back and confirm the earlier output.

## Acceptance evidence

| Check                                     | Expected result                                                                                                                            |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Missing, expired, or wrong-audience token | HTTP 401 from the protected resource. The challenge identifies the canonical resource.                                                     |
| Missing scope or cross-project principal  | HTTP 403 or no access to the requested capability.                                                                                         |
| Revocation on a warm worker               | A revoked member, capability grant, or connector credential prevents subsequent dispatch.                                                  |
| Resend replay                             | The same event ID and payload returns the original provider ID within the provider window. A changed payload with the same event ID fails. |
| Redaction                                 | Management traces contain states and error codes. Logs and exported artifacts contain no raw credentials or provider bodies.               |
| Limits and cancellation                   | Oversized arguments fail before dispatch. A cancelled controlled slow operation stops within its budget and returns no successful output.  |
| Stale approval and rollback               | A newer draft invalidates activation of its stale approval. Rollback restores the approved prior revision and records an audit event.      |
| Clean setup                               | Migrations and verification pass against disposable services. CI passes for the tested revision.                                           |

Use the [MVP tracker](../MVP_TRACKER.md) to record open checks and link verified evidence.
