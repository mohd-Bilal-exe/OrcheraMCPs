import { ArrowLeft } from '@phosphor-icons/react/ssr';
import Link from 'next/link';
import { StudioChrome } from '../../../../chrome';
import {
  listCapabilities,
  listProjects,
  readDeployment,
  readDraft,
  readProjectConnections,
  listProjectPins,
} from '../../../../data';
import { DraftEditor } from '../../../../editor/draft-editor';
import { ExternalDraft } from '../../../../editor/external-draft';
import { emptyStarterGraph } from '../../../../editor/model';
import { StudioEntry } from '../../../../entry';

export default async function CapabilityPage({
  params,
}: {
  params: Promise<{ projectId: string; capabilityId: string }>;
}) {
  const { projectId, capabilityId } = await params;
  const projects = await listProjects();
  if (projects.status !== 'ready') return <StudioEntry status={projects.status} />;
  const project = projects.value.find(item => item.id === projectId);
  const capabilities = project ? await listCapabilities(project.id) : undefined;
  if (capabilities?.status === 'signed-out') return <StudioEntry />;
  const capability =
    capabilities?.status === 'ready'
      ? capabilities.value.find(item => item.id === capabilityId)
      : undefined;
  const revision = capability?.headRevision ?? 0;
  const draft =
    capability && revision > 0 ? await readDraft(projectId, capability.id, revision) : undefined;
  if (draft?.status === 'signed-out') return <StudioEntry />;
  const deployment =
    capability && draft?.status === 'ready'
      ? await readDeployment(projectId, capability.id)
      : undefined;
  if (deployment?.status === 'signed-out') return <StudioEntry />;
  const [connections, pins] = project
    ? await Promise.all([readProjectConnections(projectId), listProjectPins(projectId)])
    : [undefined, undefined];
  const projectHref = `/studio/projects/${encodeURIComponent(projectId)}`;

  return (
    <StudioChrome signedIn {...(project ? { projectName: project.name } : {})}>
      <section className="py-8 sm:py-12">
        <Link
          href={project ? projectHref : '/studio'}
          data-studio-navigation
          className="studio-meta mb-4 inline-flex items-center gap-2 text-muted hover:text-accent"
        >
          <ArrowLeft size={15} aria-hidden="true" /> {project ? 'Back to project' : 'All projects'}
        </Link>
        {capability && (!draft || draft.status === 'ready') ? (
          draft?.value.graph === null && deployment ? (
            <ExternalDraft
              key={`${capability.id}:${revision}`}
              projectId={projectId}
              showMcpLinks={Boolean(process.env.ORCHERA_STUDIO_PUBLIC_ORIGIN)}
              capability={capability}
              pinId={draft.value.externalMcpPinId}
              revision={revision}
              deployment={deployment}
            />
          ) : (
            <DraftEditor
              key={`${capability.id}:${revision}`}
              projectId={projectId}
              showMcpLinks={Boolean(process.env.ORCHERA_STUDIO_PUBLIC_ORIGIN)}
              capability={capability}
              initialGraph={draft?.value.graph ?? emptyStarterGraph(capability.id)}
              deployment={deployment}
              connections={connections?.status === 'ready' ? connections.value.connections : []}
              pins={pins?.status === 'ready' ? pins.value.pins : []}
            />
          )
        ) : (
          <div role="status">
            <h1 className="text-3xl font-semibold tracking-tight">
              {capability || capabilities?.status === 'unavailable'
                ? 'Couldn’t load the draft'
                : 'Capability unavailable'}
            </h1>
            {capability && (
              <p className="mt-3 text-muted">
                Reload the page to try fetching the saved revision again.
              </p>
            )}
          </div>
        )}
      </section>
    </StudioChrome>
  );
}
