# ADR-014 Progressive node configuration

**Status** — Implemented and verified under CAP-01. The inspector and default port visibility were subsequently updated by [ADR-019](ADR-019-shared-graph-authoring-and-json.md).

## Decision

Keep runtime input and output schemas, logical typed ports, and canvas handles distinct. Use meaningful primary typed ports by default where the operation supplies them. Show additional explicitly exposed ports and ports connected in an existing saved graph. Render terminal and branch ports according to their semantics. Port IDs stay stable across presentation changes.

Open a keyboard-accessible modal for configuration, bindings, and port exposure. Stage changes in the modal, preview their effects, and ask for confirmation before removing a connected port. Apply changes together in one undoable graph edit. Cancel leaves the saved revision and pending draft edits as they were.

Persist labels and exposure as authoring metadata. Retain existing port IDs, bindings, and edges. The compiler still resolves explicit wires and implicit dependencies into indexed transfers. Verify that editing and reopening existing revisions produces equivalent execution results.

## Alternatives and consequences

Showing every logical port makes larger graphs harder to scan. Introducing execution-order handles would extend the compiler and graph semantics. Typed data handles support compact presentation using the current dependency model.

## What changed

The canvas emphasizes primary typed data ports and reveals additional ports by author choice or existing connections. Configuration moves into a modal with atomic apply and undo. See the [design language](../../design.md).
