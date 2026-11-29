/** Versioned dependency topology projected from an authoring graph. */
export interface GraphTopology {
  schemaVersion: 1;
  nodeIds: readonly string[];
  edges: readonly {
    sourceNodeId: string;
    targetNodeId: string;
  }[];
  entryNodeId: string;
  terminalNodeIds: readonly string[];
}

/** Dependency arrays are indexed by topological order. */
export interface CompiledTopology {
  schemaVersion: 1;
  nodeIds: readonly string[];
  dependents: readonly (readonly number[])[];
  dependencyCounts: readonly number[];
  entryIndex: number;
  terminalIndices: readonly number[];
}
