import { ArrowLeft } from '@phosphor-icons/react/ssr';
import Link from 'next/link';
import { StudioChrome } from '../../chrome';
import { listCapabilities, listExternalMcpTargets, listProjects } from '../../data';
import { StudioEntry } from '../../entry';
import { ProjectTools } from '../../project-tools';

export default async function ProjectPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const projects = await listProjects();
  if (projects.status !== 'ready') return <StudioEntry status={projects.status} />;

  const project = projects.value.find(item => item.id === projectId);
  const [capabilities, upstreams] = project
    ? await Promise.all([listCapabilities(project.id), listExternalMcpTargets(project.id)])
    : [{ status: 'missing' as const }, { status: 'missing' as const }];
  if (capabilities.status === 'signed-out') return <StudioEntry />;
  if (capabilities.status !== 'ready' || !project) {
    const unavailable = capabilities.status === 'unavailable';
    return (
      <StudioChrome signedIn>
        <section className="max-w-xl py-16">
          <h1 className="text-3xl font-semibold tracking-tight">
            {unavailable ? 'Couldn’t load capabilities' : 'Project unavailable'}
          </h1>
          <p className="mt-3 text-muted">
            {unavailable ? 'Try reloading this project.' : 'Open a project from your workspace.'}
          </p>
          <Link className="studio-button mt-6" href="/studio">
            <ArrowLeft size={16} aria-hidden="true" /> All projects
          </Link>
        </section>
      </StudioChrome>
    );
  }

  return (
    <StudioChrome signedIn projectName={project.name}>
      <section className="studio-enter py-10 sm:py-15">
        <div className="border-b border-line pb-7">
          <Link
            href="/studio"
            className="studio-meta mb-4 inline-flex items-center gap-2 text-muted hover:text-accent"
          >
            <ArrowLeft size={15} aria-hidden="true" /> All projects
          </Link>
          <h1 className="text-4xl font-semibold tracking-[-0.065em] break-words sm:text-6xl">
            {project.name}
          </h1>
          <p className="mt-3 text-muted">Capabilities and their current draft revisions.</p>
        </div>
        <ProjectTools
          key={project.id}
          projectId={project.id}
          capabilities={capabilities.value}
          upstreamUrls={upstreams.status === 'ready' ? upstreams.value.urls : undefined}
        />
      </section>
    </StudioChrome>
  );
}
