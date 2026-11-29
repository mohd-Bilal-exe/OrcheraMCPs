export type Plane = 'control' | 'execution';

export interface HealthResponse {
  status: 'ok';
  plane: Plane;
}
