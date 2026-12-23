# ADR-015 Published Resend capability

**Status** — Local draft and published paths verified under CAP-02. The live send is pending.

## Capability contract

The Resend Email node sends one transactional message per call. Its primary input is a recipient address and its output is the provider email ID. The node supports a fixed sender, recipient allowlist, a vault credential reference scoped to `https://api.resend.com`, subject, and plain-text or HTML content. Subject and content support field bindings. The connector sends JSON using bounded HTTPS to `POST https://api.resend.com/emails`. Prefer a Resend sending-access key restricted to the sender domain. See [Resend Send Email](https://resend.com/docs/api-reference/emails/send-email) and [Resend API key permissions](https://resend.com/changelog/new-api-key-permissions).

## Approval and invocation

- The project Studio includes a dedicated Resend API key form backed by the existing origin-bound encrypted vault and a named credential selector in the node inspector. An owner-authorized management agent can discover credential metadata and the Studio setup link. The key itself is entered through the owner dashboard session.

- A project owner explicitly confirms a saved-draft send, subject to the configured sender and recipient policy.
- Publishing requires approval of the exact revision. The approval review shows the sender, allowlist, and credential selection. The immutable artifact carries the policy and credential reference.
- A published invocation requires the correct resource token and scope, current project membership, an active approved deployment, and a PostgreSQL Resend capability grant. Project owners manage those grants in Studio through the dashboard-session API. The read path exposes current member IDs, roles and grant state to the owner. Enforce the artifact's sender and recipient restrictions before dispatch. The vault checks the active deployment, membership-backed grant, exact credential reference, and fixed origin in one query before decrypting. General vault management requires an owner session.
- Check revocation before each dispatch, including warm-cache calls and after rollback. Keep generic outbound graph connectors outside this publication slice.
- Require a caller-supplied `eventId` argument on published calls. The graph may contain one Resend node and reserves this argument for the invocation. Derive the provider idempotency key from project, capability, and event ID. Draft tests use a separate revision-scoped namespace. Attempt the send once per invocation. On ambiguous failure after dispatch, surface an unknown outcome and allow the caller to resubmit the same event and payload within Resend’s 24-hour idempotency window. Keep replays against the same Resend account because the provider enforces deduplication. A returned provider ID represents acceptance. See [Resend idempotency keys](https://resend.com/docs/dashboard/emails/idempotency-keys).
- Report sanitized errors and record the authorized capability, revision, timing, and outcome. Keep addresses, message contents, credential values, and raw provider payloads out of audit and logs.

## Acceptance

Exercise confirmed draft execution and published calls over MCP. Verify denied recipients, revoked credentials and grants, cross-project isolation, rollback, duplicate events, mismatched replay payloads, timeouts, and redaction. Use a controlled upstream in automation and an explicitly authorized [Resend test recipient](https://resend.com/docs/dashboard/emails/send-test-emails) for live verification.

## What changed

Resend becomes the first planned published outbound graph connector. Owners preapprove a bounded send policy at publication, and explicitly granted callers can invoke it within that policy. See the [MVP tracker](../MVP_TRACKER.md).
