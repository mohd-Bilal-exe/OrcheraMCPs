'use client';

import { useId } from 'react';

export function StudioHelp({ topic, children }: { topic: string; children: string }) {
  const id = useId();
  return (
    <span className="inline-flex align-middle">
      <button
        type="button"
        aria-label={`Help: ${topic}`}
        popoverTarget={id}
        className="ml-2 inline-grid size-7 place-items-center rounded-full border border-line text-sm font-semibold text-muted hover:border-accent hover:text-accent"
      >
        ?
      </button>
      <span
        id={id}
        popover="auto"
        className="fixed inset-0 m-auto h-fit w-[min(22rem,90vw)] border border-line bg-panel p-5 text-left text-sm font-normal normal-case tracking-normal text-foreground shadow-xl backdrop:bg-black/40"
      >
        <strong className="mb-2 block text-base">{topic}</strong>
        {children}
        <button
          type="button"
          popoverTarget={id}
          popoverTargetAction="hide"
          className="studio-button mt-4 block"
        >
          Close
        </button>
      </span>
    </span>
  );
}
