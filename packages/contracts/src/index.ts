export type Plane = 'control' | 'execution';

export type { CompiledTopology, GraphTopology } from './graph-topology.js';
export type { DeploymentOverview, DeploymentVersion } from './deployment.js';

export interface HealthResponse {
  status: 'ok';
  plane: Plane;
}

export {
  builtInNodeSpecs,
  handleConnectionIssue,
  httpsMethods,
  nodeHandles,
  parseHttpsTarget,
} from './graph.js';
export type {
  BindingSource,
  CapabilityRevisionSource,
  CompiledTransfer,
  GraphArtifact,
  GraphBinding,
  GraphDefinition,
  HandleType,
  HttpsRequestConfig,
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
