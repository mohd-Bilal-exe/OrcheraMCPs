'use client';

import { StudioHelp } from './studio-help';
import { ArrowUpRight, Cube, FolderSimple, MagnifyingGlass, Archive } from '@phosphor-icons/react';
import { motion, useReducedMotion } from 'framer-motion';
import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Capability, Project } from './data';

type CollectionProps =
  | { kind: 'projects'; items: Project[] }
  | { kind: 'capabilities'; items: Capability[]; projectId: string };

export function Collection(props: CollectionProps) {
  const { kind, items } = props;
  const [filter, setFilter] = useState('');
  const [archiving, setArchiving] = useState<string>();
  const [archiveError, setArchiveError] = useState('');
  const router = useRouter();
  async function archive(item: Capability) {
    if (
      props.kind !== 'capabilities' ||
      archiving ||
      !window.confirm(`Archive ${item.title}? Its MCP tool will become unavailable.`)
    )
      return;
    setArchiving(item.id);
    setArchiveError('');
    try {
      const response = await fetch(
        `/api/projects/${encodeURIComponent(props.projectId)}/capabilities/${encodeURIComponent(item.id)}`,
        { method: 'DELETE' }
      );
      if (!response.ok) throw new Error('Archive failed');
      router.refresh();
    } catch {
      setArchiveError('Could not archive the capability.');
    } finally {
      setArchiving(undefined);
    }
  }
  const reduceMotion = useReducedMotion();
  const query = filter.trim().toLowerCase();
  const filtered: (Project | Capability)[] = items.filter((item: Project | Capability) =>
    `${item.name} ${'title' in item ? item.title : ''}`.toLowerCase().includes(query)
  );
  const Icon = kind === 'projects' ? FolderSimple : Cube;

  return (
    <section
      className="min-w-0 border border-line bg-panel"
      aria-label={kind === 'projects' ? 'Projects' : 'Capabilities'}
    >
      {archiveError && (
        <p role="alert" className="p-3 text-error">
          {archiveError}
        </p>
      )}
      {items.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4 sm:px-5">
          <label className="relative w-full sm:w-auto">
            <span className="sr-only">Search {kind}</span>
            <MagnifyingGlass
              size={16}
              className="pointer-events-none absolute top-3.5 left-3 text-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              className="studio-field pl-9 sm:w-64"
              value={filter}
              onChange={event => setFilter(event.currentTarget.value)}
              placeholder={`Search ${kind}`}
            />
          </label>
          <p className="studio-meta text-muted" role="status">
            {filtered.length}
            {query && ` of ${items.length}`}{' '}
            {!query && filtered.length === 1
              ? kind === 'projects'
                ? 'project'
                : 'capability'
              : kind}
          </p>
        </div>
      )}
      {filtered.length > 0 ? (
        <ul className="divide-y divide-line">
          {filtered.map((item, index) => (
            <motion.li
              key={item.id}
              initial={reduceMotion ? false : { opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                type: 'spring',
                stiffness: 120,
                damping: 20,
                delay: Math.min(index, 5) * 0.04,
              }}
            >
              {'title' in item && props.kind === 'capabilities' ? (
                <div className="flex items-center">
                  <Link
                    href={`/studio/projects/${encodeURIComponent(props.projectId)}/capabilities/${encodeURIComponent(item.id)}`}
                    className="group grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-4 transition-colors hover:bg-accent/5 focus-visible:outline-offset-[-2px] sm:grid-cols-[auto_minmax(0,1fr)_auto_auto] sm:px-5"
                  >
                    <Icon size={20} className="text-accent" aria-hidden="true" />
                    <div className="min-w-0 break-words">
                      <p className="font-medium">{item.title}</p>
                      <code className="text-xs text-muted">{item.name}</code>
                    </div>
                    <span className="studio-meta col-start-2 row-start-2 font-normal text-muted sm:col-start-auto sm:row-start-auto">
                      {item.headRevision > 0 ? `Draft r${item.headRevision}` : 'No draft yet'}
                    </span>
                    <ArrowUpRight
                      size={16}
                      className="col-start-3 row-start-1 text-muted group-hover:text-accent sm:col-start-auto sm:row-start-auto"
                      aria-hidden="true"
                    />
                  </Link>
                  <button
                    type="button"
                    className="studio-button mr-3"
                    disabled={Boolean(archiving)}
                    onClick={() => void archive(item)}
                    aria-label={`Archive ${item.title}`}
                  >
                    <Archive size={15} /> Archive
                  </button>
                </div>
              ) : (
                <Link
                  href={`/studio/projects/${encodeURIComponent(item.id)}`}
                  className="group grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-4 px-4 py-4 transition-colors hover:bg-accent/5 focus-visible:outline-offset-[-2px] sm:px-5"
                >
                  <Icon size={20} className="text-accent" aria-hidden="true" />
                  <span className="font-medium break-words">{item.name}</span>
                  <ArrowUpRight
                    size={16}
                    className="text-muted group-hover:text-accent"
                    aria-hidden="true"
                  />
                </Link>
              )}
            </motion.li>
          ))}
        </ul>
      ) : (
        <div className="px-5 py-11 sm:px-8">
          <Icon size={26} className="mb-4 text-accent" aria-hidden="true" />
          <h2 className="text-lg font-semibold tracking-tight">
            <StudioHelp topic="Browse Studio">
              Open an item to view its capabilities or edit its draft. Use the list controls to find
              an existing item.
            </StudioHelp>
            {query ? 'No matching results' : `No ${kind} yet`}
          </h2>
          <p className="mt-2 max-w-[42ch] text-sm leading-relaxed text-muted">
            {query
              ? 'Try a different search.'
              : kind === 'projects'
                ? 'Create a project to start organizing your tools.'
                : 'Add a capability to reserve a tool name in this project.'}
          </p>
          {query && (
            <button type="button" onClick={() => setFilter('')} className="studio-button mt-4">
              Clear search
            </button>
          )}
        </div>
      )}
    </section>
  );
}
