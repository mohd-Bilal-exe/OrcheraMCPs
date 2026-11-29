export type Plane = 'control' | 'execution';

export type { CompiledTopology, GraphTopology } from './graph-topology.js';

export interface HealthResponse {
  status: 'ok';
  plane: Plane;
}
