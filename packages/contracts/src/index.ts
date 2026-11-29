export type Plane = 'control' | 'execution';

export type { CompiledTopology, GraphTopology } from './graph-topology.js';

export interface HealthResponse {
  status: 'ok';
  plane: Plane;
}

export { builtInNodeSpecs, handleConnectionIssue, nodeHandles } from './graph.js';
export type {
  BindingSource,
  CompiledTransfer,
  GraphArtifact,
  GraphBinding,
  GraphDefinition,
  HandleType,
  LiteralValue,
  NodeHandle,
  NodeInstance,
  NodeSpec,
  ObjectSchema,
} from './graph.js';

export type {
  ExecutionErrorCode,
  ExecutionFailure,
  ExecutionNodeState,
  GraphExecutionResult,
} from './execution.js';
