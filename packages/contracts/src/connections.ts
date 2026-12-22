export interface ProjectConnection {
  readonly id: string;
  readonly name: string;
  readonly kind: 'https' | 'external-mcp';
  readonly url: string;
  readonly origin: string;
  readonly operations: readonly string[];
  readonly requiresCredential: boolean;
  readonly credentialId: string | null;
  readonly status: 'pending' | 'approved' | 'revoked';
}

export interface ProjectConnectionSettings {
  readonly publicReadsEnabled: boolean;
  readonly agentPublishEnabled: boolean;
  readonly role: 'owner' | 'editor';
  readonly connections: readonly ProjectConnection[];
}
