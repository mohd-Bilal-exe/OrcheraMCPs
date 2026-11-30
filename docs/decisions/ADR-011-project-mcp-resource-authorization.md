# ADR-011 Project MCP resource authorization

Status: Accepted for local MVP-09 verification. The production OAuth provider remains open.

Expose the configured tool endpoint at `/mcp/projects/:projectId` on the execution plane. Its protected-resource metadata advertises the exact HTTPS resource and the configured issuer. Verify RS256 access tokens against the operator-configured JWKS URL. Require the exact issuer, one audience equal to this project's resource, expiration, subject, and the `mcp:tools` scope. Honor not-before when present. Dashboard sessions serve the control plane only.

Map the verified issuer and subject to a current PostgreSQL project membership. Operator configuration grants each subject a set of capability IDs within a project. Discovery and invocation both resolve active artifacts through those grants. Grants follow capability IDs through an approved alias change. Archived capabilities, disabled upstream targets, and missing grants or membership are denied on the next request. A bearer-backed upstream also requires the current project owner and active origin-bound vault credential. Its result is limited to a success flag.

The MCP SDK serves both supported protocol eras. Requests authorize before artifact lookup, and tool calls reuse the bounded external MCP client to recheck the pinned schema, validate arguments, and invoke the approved target once. Inbound authorization headers and dashboard cookies stay outside the upstream adapter. The listener binds to loopback. With no resource configuration it serves liveness only.

The same grants cover deterministic graph artifacts. Discovery uses their stored tool schemas and invocation passes the stored compilation and request cancellation signal to the bounded runtime. Published graph connector authorization, live OAuth discovery and negative cases, provider selection, and release verification remain open. [MCP authorization specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)
