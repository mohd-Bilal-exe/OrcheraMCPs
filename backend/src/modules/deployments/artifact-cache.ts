import { createHash } from 'node:crypto';

interface SharedArtifactCache {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
}

interface ArtifactVersion {
  readonly capabilityId: string;
  readonly id: string;
  readonly digest: string;
}

const maxEntries = 32;
const maxArtifactBytes = 256 * 1024;
const sharedTtlSeconds = 300;

export class ArtifactCache<Artifact> {
  private readonly local = new Map<string, Artifact>();

  private readonly shared: SharedArtifactCache | undefined;

  constructor(shared?: SharedArtifactCache) {
    this.shared = shared;
  }

  private key(projectId: string, version: ArtifactVersion) {
    return `orchera:artifact:v1:${projectId}:${version.capabilityId}:${version.id}:${version.digest}`;
  }

  async get(projectId: string, version: ArtifactVersion): Promise<Artifact | undefined> {
    const key = this.key(projectId, version);
    const cached = this.local.get(key);
    if (cached !== undefined) {
      this.local.delete(key);
      this.local.set(key, cached);
      return cached;
    }
    const serialized = await this.shared?.get(key).catch(() => null);
    if (!serialized || Buffer.byteLength(serialized) > maxArtifactBytes) return;
    // PostgreSQL supplies the digest for this request. Only its exact serialized artifact is accepted.
    if (createHash('sha256').update(serialized).digest('hex') !== version.digest) return;
    const artifact = JSON.parse(serialized) as Artifact;
    this.remember(key, artifact);
    return artifact;
  }

  async store(projectId: string, version: ArtifactVersion, serialized: string): Promise<Artifact> {
    const artifact = JSON.parse(serialized) as Artifact;
    if (Buffer.byteLength(serialized) <= maxArtifactBytes) {
      const key = this.key(projectId, version);
      this.remember(key, artifact);
      await this.shared?.set(key, serialized, 'EX', sharedTtlSeconds).catch(() => undefined);
    }
    return artifact;
  }

  private remember(key: string, artifact: Artifact) {
    this.local.delete(key);
    this.local.set(key, artifact);
    if (this.local.size > maxEntries) this.local.delete(this.local.keys().next().value!);
  }
}
