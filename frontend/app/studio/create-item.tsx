'use client';

import { StudioHelp } from './studio-help';
import { Plus } from '@phosphor-icons/react';
import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition, type FormEvent } from 'react';
import type { Project } from './data';

export function CreateItem({
  projectId,
  toolPin,
}: {
  projectId?: string;
  toolPin?: { value: string; set: (value: string) => void };
}) {
  const router = useRouter();
  const titleRef = useRef<HTMLInputElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const [navigating, startTransition] = useTransition();
  const pending = submitting || navigating;
  const [error, setError] = useState('');
  const [created, setCreated] = useState('');
  const noun = projectId ? 'capability' : 'project';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const title = String(fields.get('title') ?? '').trim();
    const name = String(fields.get('name') ?? '').trim();
    const pinId = String(fields.get('pinId') ?? '').trim();
    setError('');
    setCreated('');
    if (!title) {
      setError('Enter a name.');
      titleRef.current?.focus();
      return;
    }
    setSubmitting(true);
    try {
      const response = await fetch(
        projectId ? `/api/projects/${encodeURIComponent(projectId)}/capabilities` : '/api/projects',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            projectId ? { title, name, ...(pinId ? { pinId } : {}) } : { name: title }
          ),
          signal: AbortSignal.timeout(10_000),
        }
      );
      if (response.status === 401) {
        router.refresh();
        setError('Your session expired. Sign in to continue.');
        return;
      }
      if (response.status === 409 && projectId) {
        setError('This project already has a capability with that tool name.');
        return;
      }
      if (response.status === 404 && projectId) {
        setError(
          pinId
            ? 'This tool pin is unavailable to your project owner account.'
            : 'This project is no longer available.'
        );
        return;
      }
      if (!response.ok) {
        setError(
          response.status === 400
            ? pinId
              ? 'Check the name and tool pin ID, then try again.'
              : 'Check the name and try again.'
            : `Couldn’t create the ${noun}. Try again.`
        );
        return;
      }
      if (!projectId) {
        const project = (await response.json()) as Project;
        startTransition(() => router.push(`/studio/projects/${encodeURIComponent(project.id)}`));
        return;
      }
      form.reset();
      toolPin?.set('');
      setCreated(`${title} was created.`);
      startTransition(() => router.refresh());
    } catch {
      setError(`Couldn’t confirm creation. Refresh the list before retrying.`);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <aside className="h-fit border border-line bg-panel p-5 sm:p-6" aria-labelledby="create-title">
      <h2 id="create-title" className="text-lg font-semibold tracking-tight">
        New {noun}
        <StudioHelp topic="Create a project or capability">
          A project groups tools and permissions. A capability starts as a draft. Its tool name is
          what agents call after publication.
        </StudioHelp>
      </h2>
      <form onSubmit={submit} aria-busy={pending} className="mt-5 flex flex-col gap-4">
        <fieldset disabled={pending} className="flex min-w-0 flex-col gap-4">
          <label className="grid gap-2 text-sm">
            {projectId ? 'Display name' : 'Project name'}
            <input
              ref={titleRef}
              id={projectId ? 'capability-title' : undefined}
              className="studio-field"
              name="title"
              maxLength={120}
              required
              placeholder={projectId ? 'Add numbers' : 'Utilities'}
            />
          </label>
          {projectId && (
            <label className="grid gap-2 text-sm">
              Tool name
              <input
                className="studio-field font-mono"
                name="name"
                maxLength={64}
                pattern="[A-Za-z0-9_\-]+"
                required
                placeholder="add_numbers"
                aria-describedby="tool-name-hint"
              />
              <span id="tool-name-hint" className="text-xs text-muted">
                Letters, numbers, underscores, and hyphens.
              </span>
            </label>
          )}
          {projectId && (
            <label className="grid gap-2 text-sm">
              External MCP tool pin ID (optional)
              <input
                className="studio-field font-mono"
                name="pinId"
                maxLength={36}
                pattern="[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"
                aria-describedby="external-pin-hint"
                {...(toolPin
                  ? { value: toolPin.value, onChange: event => toolPin.set(event.target.value) }
                  : {})}
              />
              <span id="external-pin-hint" className="text-xs text-muted">
                Enter an approved pin from this project to create a direct re-export draft.
              </span>
            </label>
          )}
          {error && (
            <p role="alert" className="text-sm text-error">
              {error}
            </p>
          )}
          <button className="studio-action" type="submit">
            <Plus size={16} weight="bold" aria-hidden="true" />{' '}
            {pending ? 'Creating…' : `Create ${noun}`}
          </button>
        </fieldset>
        {created && (
          <p role="status" className="text-sm text-accent">
            {created}
          </p>
        )}
      </form>
    </aside>
  );
}
