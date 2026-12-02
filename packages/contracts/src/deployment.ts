export interface DeploymentVersion {
  readonly id: string;
  readonly name: string;
  readonly revision: number;
  readonly publishedAt: string;
}

export interface DeploymentOverview {
  readonly deploymentId: string | null;
  readonly name: string | null;
  readonly activeRevision: number | null;
  readonly activeResend?: boolean;
  readonly draftRevision: number;
  readonly draftName: string;
  readonly pendingApproval: { readonly id: string; readonly expiresAt: string } | null;
  readonly reviewRequest?: { readonly requestedAt: string } | null;
  readonly versions: readonly DeploymentVersion[];
  readonly nextCursor: string | null;
}

export interface ResendGrantMember {
  readonly memberId: string;
  readonly role: 'owner' | 'editor';
  readonly self: boolean;
  readonly enabled: boolean;
}
