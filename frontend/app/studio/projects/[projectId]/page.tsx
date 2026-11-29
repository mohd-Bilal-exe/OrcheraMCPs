import { ArrowLeft } from '@phosphor-icons/react/ssr';
import Link from 'next/link';
import { StudioChrome } from '../../chrome';
import { Collection } from '../../collection';
import { CreateItem } from '../../create-item';
import { listCapabilities, listProjects } from '../../data';
import { StudioEntry } from '../../entry';

export default async function ProjectPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const projects = await listProjects();
  if (projects.status !== 'ready')
    return <StudioEntry unavailable={projects.status !== 'signed-out'} />;

  const project = projects.value.find(item => item.id === projectId);
  const capabilities = project
    ? await listCapabilities(project.id)
    : { status: 'missing' as const };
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
        <div className="mt-7 grid items-start gap-5 md:grid-cols-[minmax(0,1fr)_minmax(16rem,0.47fr)] xl:gap-8">
          <Collection kind="capabilities" items={capabilities.value} projectId={project.id} />
          <CreateItem key={project.id} projectId={project.id} />
        </div>
      </section>
    </StudioChrome>
  );
}
