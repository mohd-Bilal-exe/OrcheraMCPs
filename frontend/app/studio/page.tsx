import type { Metadata } from 'next';
import { StudioChrome } from './chrome';
import { Collection } from './collection';
import { CreateItem } from './create-item';
import { listProjects, readAccountId } from './data';
import { StudioEntry } from './entry';

export const metadata: Metadata = { title: 'Studio Projects | Orchera' };

export default async function StudioPage() {
  const [projects, account] = await Promise.all([
    listProjects(),
    process.env.ORCHERA_STUDIO_PUBLIC_ORIGIN ? readAccountId() : undefined,
  ]);
  if (projects.status !== 'ready') return <StudioEntry status={projects.status} />;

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
          <div className="grid gap-5">
            <CreateItem />
            {account?.status === 'ready' && (
              <section className="border border-line bg-panel p-5">
                <label htmlFor="studio-user-id" className="text-sm font-semibold">
                  Your Orchera user ID
                </label>
                <p className="mt-1 text-sm text-muted">
                  Share it with a project owner to join their project.
                </p>
                <input
                  id="studio-user-id"
                  className="mt-3 block w-full border border-line bg-panel px-3 py-2 text-sm"
                  readOnly
                  value={account.value.userId}
                />
              </section>
            )}
          </div>
        </div>
      </section>
    </StudioChrome>
  );
}
