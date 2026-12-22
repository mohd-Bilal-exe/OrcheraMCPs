export type Plane = 'control' | 'execution';
export type { ProjectConnection, ProjectConnectionSettings } from './connections.js';

export type { CompiledTopology, GraphTopology } from './graph-topology.js';
export type { DeploymentOverview, DeploymentVersion, ResendGrantMember } from './deployment.js';

export interface HealthResponse {
  status: 'ok';
  plane: Plane;
}

export {
  builtInNodeSpecs,
  createGraphNode,
  handleConnectionIssue,
  httpsMethods,
  httpsBodyMethods,
  isPublicHttpsRead,
  httpsRequestParameters,
  isResendMailbox,
  nodeHandles,
  parseHttpsTarget,
  parseHttpsTemplate,
  resolveHttpsRequestUrl,
} from './graph.js';
export type {
  BindingSource,
  CanvasPort,
  CapabilityRevisionSource,
  CompiledTransfer,
  GraphArtifact,
  GraphBinding,
  GraphDefinition,
  HandleType,
  HttpsRequestConfig,
  LiteralValue,
  NodeCanvasPorts,
  NodeHandle,
  NodeInstance,
  NodeSpec,
  ObjectSchema,
  ResendEmailConfig,
} from './graph.js';

export type {
  ExecutionErrorCode,
  ExecutionFailure,
  ExecutionNodeState,
  GraphExecutionResult,
} from './execution.js';
