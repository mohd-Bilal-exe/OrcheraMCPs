import type { Metadata } from 'next';
import { StudioChrome } from './chrome';
import { Collection } from './collection';
import { CreateItem } from './create-item';
import { listProjects } from './data';
import { StudioEntry } from './entry';

export const metadata: Metadata = { title: 'Studio Projects | Orchera' };

export default async function StudioPage() {
  const projects = await listProjects();
  if (projects.status !== 'ready')
    return <StudioEntry unavailable={projects.status !== 'signed-out'} />;

  return (
    <StudioChrome signedIn>
      <section className="studio-enter py-10 sm:py-15">
        <div className="border-b border-line pb-7">
          <h1 className="text-4xl font-semibold tracking-[-0.065em] sm:text-6xl">Projects</h1>
          <p className="mt-3 max-w-[52ch] text-muted">
            Open a project to manage its MCP capabilities.
          </p>
        </div>
        <div className="mt-7 grid items-start gap-5 md:grid-cols-[minmax(0,1fr)_minmax(16rem,0.47fr)] xl:gap-8">
          <Collection kind="projects" items={projects.value} />
          <CreateItem />
        </div>
      </section>
    </StudioChrome>
  );
}
