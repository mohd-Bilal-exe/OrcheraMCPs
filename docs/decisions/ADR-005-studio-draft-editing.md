# ADR-005 Studio draft editing and testing

Status: Accepted for the MVP-06 editor slice.

Use React Flow as the view of the shared graph definition. Studio edits versioned NodeSpecs and projects the resulting nodes and handles into the canvas. React Flow state for selection, measurement and viewport interaction stays in the frontend. The shared graph contract owns optional node positions. Older revisions load with default positions and retain their existing graph behavior. The compiler ignores the positions when producing execution artifacts. [React Flow handles](https://reactflow.dev/learn/customization/handles)

Store editor changes through the existing optimistic revision API. Studio saves after one second without graph edits and allows an immediate manual save. A new capability's untouched starter waits for its first edit or a manual save. Studio serializes requests and saves edits made during a pending write against its acknowledged revision. This preserves the repository's existing revision checks and permits incomplete drafts that an author can validate in the inspector.

An error or stale revision pauses autosave. On a conflict, Studio can load the latest saved revision and retain the old editor graph in the current tab as a downloadable backup. Recovery leaves the latest revision intact and resumes autosave on the next edit. The backup remains in memory until the user leaves the editor.

The palette groups available built-ins by purpose. A capability draft can contain one Tool Input and one Tool Output. Computation nodes support duplication and copy/paste within the current editor. Each copy receives a fresh node ID and retains its configuration, literals and compatible incoming connections. Existing downstream connections stay attached to their original sources. Copying alone leaves the draft untouched. Duplication and paste each create one undoable graph edit.

Testing uses a named saved revision and server-supplied execution limits. The endpoint reads the revision through the membership-scoped repository, checks the browser session and origin, compiles the selected graph, and returns structured results and node states. Publication follows a separate approval workflow.

## What changed

The next Studio slice replaces persistent node configuration with a modal and introduces progressive typed port visibility. Saved revisions, bindings, and current execution stay compatible. See [ADR-014](ADR-014-progressive-node-configuration.md).
