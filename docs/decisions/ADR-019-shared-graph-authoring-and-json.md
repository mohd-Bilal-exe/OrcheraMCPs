# ADR-019 Shared graph authoring and JSON values

Status — Accepted by the project owner through the manual graph authoring choices in CODEX-0077. Extends ADR-014 and ADR-018.

Studio resolves all logical ports from the shared node registry and the saved node configuration. Required and primary ports appear immediately. Optional ports can be expanded or explicitly exposed, and connected ports remain visible. The right-side inspector stages configuration, input sources and display metadata together, previews the resulting typed handles, and applies one undoable edit. Dragging an output to the empty canvas offers compatible installed node types; the author selects the destination port explicitly.

HTTPS request settings support fixed path segments and query values or named graph inputs. Each graph input generates a required string handle. The destination origin and method remain subject to project policy and approved connection settings. An HTTP body can be text, a JSON object or an array. Public responses can expose a typed JSON object or array alongside bounded text and status. Credentialed responses and HEAD requests expose status only. Existing raw-text graph contracts remain compatible.

Unconfigured HTTPS drafts expose a provisional numeric `parameter:value` handle and initialize the visual editor with a matching path input. This lets an author wire the default numeric Tool Input before choosing the HTTPS origin. The configured URL or template determines actual runtime parameters, and the compiler still requires a valid approved destination before execution. Types can be overridden. Studio accepts pointer-drag and click-to-connect on visible typed ports, displays a connection rejection reason, and keeps compatible wires when the origin is configured.

Tool arguments and results, constant bindings and logical ports support JSON objects and arrays. Parse JSON, Select JSON field and Map JSON object provide deterministic transformations. Selection uses a JSON Pointer and an explicit result type. Invalid JSON, absent fields and type mismatches fail execution.

Studio and Management MCP share graph diagnostics for missing required inputs, unused declared arguments, disconnected nodes, invalid connections and cycles. Incomplete drafts remain saveable. Tests and publication require valid graphs. Management can read saved handle definitions and diagnostics, then use revision-checked patches to repair configuration, connections, positions and port metadata before testing. Previously published immutable artifacts remain invocable according to their existing contract and authorization. Older incomplete drafts can be repaired in place through a new revision.

The inspector replaces the modal interface in ADR-014. Project-managed connections, live authorization, bounded outbound requests and immutable deployment semantics in ADR-018 continue to govern execution.
