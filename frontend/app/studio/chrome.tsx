import { CaretRight, Graph } from '@phosphor-icons/react/ssr';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { SignOutButton } from './sign-out';

export function StudioChrome({
  children,
  signedIn = false,
  projectName,
}: {
  children: ReactNode;
  signedIn?: boolean;
  projectName?: string;
}) {
  return (
    <div className="min-h-[100dvh]">
      <a href="#studio-content" className="studio-action sr-only focus:not-sr-only">
        Skip to Studio content
      </a>
      <header className="border-line border-b bg-deep">
        <div className="studio-width flex h-17 items-center justify-between gap-5">
          <div className="flex min-w-0 items-center gap-5 sm:gap-7">
            <Link
              href="/studio"
              data-studio-navigation
              aria-label="Orchera Studio"
              className="flex shrink-0 items-center gap-2.5"
            >
              <span className="flex size-8 items-center justify-center bg-accent text-ink">
                <Graph size={20} weight="bold" aria-hidden="true" />
              </span>
              <span className="text-xl font-semibold tracking-[-0.065em]">Orchera</span>
            </Link>
            <nav
              aria-label="Studio"
              className="hidden min-w-0 items-center gap-2 border-l border-line pl-4 min-[380px]:flex sm:pl-6"
            >
              <Link
                href="/studio"
                data-studio-navigation
                className="studio-meta text-muted hover:text-foreground"
              >
                Studio
              </Link>
              {projectName && (
                <>
                  <CaretRight
                    size={12}
                    className="hidden shrink-0 text-muted sm:block"
                    aria-hidden="true"
                  />
                  <span aria-current="page" className="hidden truncate text-sm sm:inline">
                    {projectName}
                  </span>
                </>
              )}
            </nav>
          </div>
          {signedIn && <SignOutButton />}
        </div>
      </header>
      <main id="studio-content" tabIndex={-1} className="studio-width">
        {children}
      </main>
    </div>
  );
}
