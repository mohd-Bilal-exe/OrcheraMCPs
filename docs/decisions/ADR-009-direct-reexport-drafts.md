# ADR-009 Direct re-export drafts

Status: Accepted for MVP-08 draft authoring and testing.

A direct re-export is a capability in the same project tool-name namespace as graph capabilities. Its append-only revision references one immutable external MCP pin through a project-scoped foreign key. A database check requires exactly one execution source per revision. The control plane creates the capability and its first pin revision in one statement. Changing the pin creates a new revision under the existing optimistic head check. A capability keeps its execution-source type across edits.

Project owners select a pin and confirm each saved-revision test. The direct test resolves the pinned tool in the project and uses the same upstream destination, schema, credential, and one-attempt controls as an external MCP node. Archiving the capability disables further direct draft tests.

Public discovery and invocation require an immutable deployment and human approval of the exact revision. Capture the public tool name in the approved deployment so capability metadata edits cannot change a live export. MVP-09 and MVP-10 own the protected execution endpoint and publication path. The direct draft is available through the existing control-plane authoring API.
