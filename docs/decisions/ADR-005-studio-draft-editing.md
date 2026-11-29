# ADR-005 Studio draft editing and testing

Status: Accepted for the MVP-06 editor slice.

Use React Flow as the view of the shared graph definition. Studio edits versioned NodeSpecs and projects the resulting nodes and handles into the canvas. React Flow state for selection, measurement and viewport interaction stays in the frontend. The shared graph contract owns optional node positions. Older revisions load with default positions and retain their existing graph behavior. The compiler ignores the positions when producing execution artifacts. [React Flow handles](https://reactflow.dev/learn/customization/handles)

Store editor changes through the existing optimistic revision API. The first slice uses explicit saves so an author can persist an incomplete graph and validate it in the test inspector. Testing uses a named saved revision and server-supplied execution limits. The endpoint reads the revision through the membership-scoped repository, checks the browser session and origin, compiles the selected graph, and returns structured results and node states. Publication follows a separate approval workflow.
