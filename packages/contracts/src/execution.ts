export type ExecutionErrorCode =
  | 'INVALID_ARTIFACT'
  | 'INVALID_ARGUMENTS'
  | 'NODE_LIMIT'
  | 'INPUT_LIMIT'
  | 'OUTPUT_LIMIT'
  | 'DEADLINE_EXCEEDED'
  | 'CANCELLED'
  | 'NODE_FAILED';

export interface ExecutionFailure {
  readonly code: ExecutionErrorCode;
  readonly message: string;
  readonly nodeId?: string;
}

export interface ExecutionNodeState {
  readonly nodeId: string;
  readonly status:
    | 'pending'
    | 'ready'
    | 'running'
    | 'completed'
    | 'failed'
    | 'skipped'
    | 'cancelled';
}

export type GraphExecutionResult = {
  readonly nodes: readonly ExecutionNodeState[];
} & (
  | { readonly success: true; readonly output: Readonly<Record<string, unknown>> }
  | { readonly success: false; readonly error: ExecutionFailure }
);
