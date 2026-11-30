import {
  ArrowClockwise,
  ArrowSquareIn,
  ArrowSquareOut,
  Function as FunctionIcon,
  Graph,
} from '@phosphor-icons/react/ssr';
import { StudioChrome } from './chrome';
import { PrimaryLink } from './primary-link';

const stages = [
  { name: 'Tool input', detail: 'left, right', icon: ArrowSquareIn },
  { name: 'Add numbers', detail: 'math.add', icon: FunctionIcon },
  { name: 'Tool output', detail: 'sum', icon: ArrowSquareOut },
];

function Blueprint() {
  return (
    <figure
      className="studio-blueprint m-0 border border-line bg-panel"
      aria-labelledby="blueprint-title"
    >
      <figcaption className="flex items-center justify-between gap-3 border-b border-line px-5 py-4 sm:px-6">
        <span id="blueprint-title" className="studio-meta flex items-center gap-2 text-foreground">
          <Graph size={16} aria-hidden="true" className="text-accent" /> Example graph
        </span>
        <code className="font-mono text-xs text-muted">add_numbers</code>
      </figcaption>
      <ol className="studio-dot-grid flex list-none flex-col items-start px-7 py-8 sm:px-12 sm:py-11">
        {stages.map(({ name, detail, icon: Icon }, index) => (
          <li key={name} className="relative flex w-full max-w-64 flex-col items-start">
            {index > 0 && (
              <span className="studio-connector ml-8 h-9 w-px sm:h-11" aria-hidden="true" />
            )}
            <div className="studio-node flex w-full items-center gap-4 border border-line bg-panel px-4 py-3.5">
              <span className="flex size-8 shrink-0 items-center justify-center border border-accent/30 bg-accent/5 text-accent">
                <Icon size={19} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-medium">{name}</div>
                <code className="block truncate font-mono text-xs text-muted">{detail}</code>
              </div>
            </div>
          </li>
        ))}
      </ol>
    </figure>
  );
}

export function StudioEntry({
  status = 'signed-out',
}: {
  status?: 'signed-out' | 'missing' | 'unavailable';
}) {
  return (
    <StudioChrome>
      <section className="studio-enter grid min-w-0 gap-10 py-14 sm:py-20 md:min-h-[72dvh] md:grid-cols-[1fr_0.96fr] md:items-center lg:gap-20 lg:py-24">
        <div className="min-w-0">
          <div className="mb-7 h-px w-8 bg-accent" aria-hidden="true" />
          <h1 className="text-[clamp(3rem,6vw,6.4rem)] font-semibold leading-[0.95] tracking-[-0.08em]">
            Build your{' '}
            <span className="block">
              MCP tools<span className="text-accent">.</span>
            </span>
          </h1>
          <p className="mt-6 max-w-[40ch] text-base leading-relaxed text-muted sm:text-lg">
            Create a project and organize the tools you author in Studio.
          </p>
          <div className="mt-8">
            {status !== 'signed-out' ? (
              <div role="status" className="border-l border-line pl-4">
                <p className="mb-3 text-sm text-muted">
                  {status === 'missing'
                    ? 'Dashboard sign-in isn’t configured. Set up authentication on the control plane, then retry.'
                    : 'Studio couldn’t connect to the control plane. Retry once it’s available.'}
                </p>
                <a className="studio-button" href="/studio">
                  <ArrowClockwise size={16} aria-hidden="true" /> Retry connection
                </a>
              </div>
            ) : (
              <PrimaryLink href="/api/auth/login">Sign in to Studio</PrimaryLink>
            )}
          </div>
        </div>
        <Blueprint />
      </section>
    </StudioChrome>
  );
}
