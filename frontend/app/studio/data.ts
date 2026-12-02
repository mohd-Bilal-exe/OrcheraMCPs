import type { CapabilityRevisionSource, DeploymentOverview } from '@orchera/contracts';
import { headers } from 'next/headers';
import { controlOrigin } from '../../control-origin';

export interface Project {
  readonly id: string;
  readonly name: string;
}

export interface Capability {
  readonly id: string;
  readonly name: string;
  readonly title: string;
  readonly headRevision: number;
}

type Result<T> =
  | { status: 'ready'; value: T }
  | { status: 'signed-out' | 'missing' | 'unavailable' };
export type DeploymentRead = Result<DeploymentOverview>;

async function read<T>(path: string): Promise<Result<T>> {
  const requestHeaders = await headers();
  try {
    const response = await fetch(controlOrigin + path, {
      cache: 'no-store',
      redirect: 'error',
      headers: { cookie: requestHeaders.get('cookie') ?? '' },
      signal: AbortSignal.timeout(5000),
    });
    if (response.status === 401) return { status: 'signed-out' };
    if (response.status === 404) return { status: 'missing' };
    if (!response.ok) return { status: 'unavailable' };
    return { status: 'ready', value: (await response.json()) as T };
  } catch {
    return { status: 'unavailable' };
  }
}

export function listProjects() {
  return read<Project[]>('/api/projects');
}

export function listCapabilities(projectId: string) {
  return read<Capability[]>(`/api/projects/${encodeURIComponent(projectId)}/capabilities`);
}

export function listExternalMcpTargets(projectId: string) {
  return read<{ urls: string[] }>(
    `/api/projects/${encodeURIComponent(projectId)}/external-mcp/targets`
  );
}
export function readDraft(projectId: string, capabilityId: string, revision: number) {
  return read<CapabilityRevisionSource & { revision: number }>(
    `/api/projects/${encodeURIComponent(projectId)}/capabilities/${encodeURIComponent(capabilityId)}/revisions/${revision}`
  );
}

export function readDeployment(projectId: string, capabilityId: string): Promise<DeploymentRead> {
  return read<DeploymentOverview>(
    `/api/projects/${encodeURIComponent(projectId)}/capabilities/${encodeURIComponent(capabilityId)}/deployments`
  );
}
