import type {
  CapabilityRevisionSource,
  DeploymentOverview,
  ProjectConnectionSettings,
} from '@orchera/contracts';
import { request } from 'node:http';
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

export interface CapabilityProfile {
  id: string;
  name: string;
  enabled: boolean;
  capabilityIds: string[];
}

export interface ProjectMcpMember {
  userId: string;
  email?: string;
  role: 'owner' | 'editor';
  isSelf: boolean;
  execution: string[];
  management: boolean;
}
export interface ProjectCredentialMetadata {
  id: string;
  name: string;
  origin: string;
}
export interface ProjectPinMetadata {
  id: string;
  url: string;
  snapshot: { name: string; description: string };
}

type Result<T> =
  | { status: 'ready'; value: T }
  | { status: 'signed-out' | 'missing' | 'unavailable' };
export type DeploymentRead = Result<DeploymentOverview>;

function readThroughRehearsal<T>(path: string, cookie: string, publicOrigin: string) {
  return new Promise<Result<T>>((resolve, reject) => {
    const req = request(
      controlOrigin + path,
      { headers: { cookie, host: new URL(publicOrigin).host }, signal: AbortSignal.timeout(5000) },
      async response => {
        const status = response.statusCode;
        if (status !== 200) {
          response.resume();
          resolve({
            status: status === 401 ? 'signed-out' : status === 404 ? 'missing' : 'unavailable',
          });
          return;
        }
        try {
          let json = '';
          response.setEncoding('utf8');
          for await (const chunk of response) json += chunk;
          resolve({ status: 'ready', value: JSON.parse(json) as T });
        } catch (error) {
          reject(error);
        }
      }
    );
    req.once('error', reject).end();
  });
}

async function read<T>(path: string): Promise<Result<T>> {
  const requestHeaders = await headers();
  const publicOrigin = process.env.ORCHERA_STUDIO_PUBLIC_ORIGIN;
  const cookie = requestHeaders.get('cookie') ?? '';
  try {
    if (publicOrigin) return await readThroughRehearsal<T>(path, cookie, publicOrigin);
    const response = await fetch(controlOrigin + path, {
      cache: 'no-store',
      redirect: 'error',
      headers: { cookie },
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

export function readProjectMcpAccess(projectId: string) {
  return read<{
    enabled: boolean;
    canManage: boolean;
    canInvite?: boolean;
    canManageEditors?: boolean;
  }>(`/api/projects/${encodeURIComponent(projectId)}/mcp-access`);
}

export function readAccountId() {
  return read<{ userId: string }>('/api/account-id');
}

export function listCapabilityProfiles(projectId: string) {
  return read<CapabilityProfile[]>(`/api/projects/${encodeURIComponent(projectId)}/profiles`);
}

export function listProjectMcpGrants(projectId: string) {
  return read<ProjectMcpMember[]>(`/api/projects/${encodeURIComponent(projectId)}/mcp-grants`);
}

export function readProjectConnections(projectId: string) {
  return read<ProjectConnectionSettings>(
    `/api/projects/${encodeURIComponent(projectId)}/connections`
  );
}

export function listProjectCredentials(projectId: string) {
  return read<ProjectCredentialMetadata[]>(
    `/api/projects/${encodeURIComponent(projectId)}/credentials`
  );
}

export function listProjectPins(projectId: string) {
  return read<{ pins: ProjectPinMetadata[] }>(
    `/api/projects/${encodeURIComponent(projectId)}/external-mcp/pins`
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
