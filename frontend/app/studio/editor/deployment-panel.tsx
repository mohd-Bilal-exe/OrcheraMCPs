'use client';

import { StudioHelp } from '../studio-help';
import type { DeploymentOverview, HttpsRequestConfig, ResendEmailConfig } from '@orchera/contracts';
import { useCallback, useEffect, useState } from 'react';
import type { DeploymentRead } from '../data';
import Link from 'next/link';
import { ResendAccess } from './resend-access';

export function DeploymentPanel({
  projectId,
  endpoint,
  draftName,
  revision,
  initial,
  draftBusy = false,
  draftInvalid = false,
  resend,
  httpsRequests = [],
}: {
  projectId: string | undefined;
  endpoint: string;
  draftName: string;
  revision: number;
  initial?: DeploymentRead | undefined;
  draftBusy?: boolean;
  draftInvalid?: boolean;
  resend?: ResendEmailConfig | undefined;
  httpsRequests?: readonly HttpsRequestConfig[];
}) {
  const [read, setRead] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selection, setSelection] = useState('');
  const [confirmResend, setConfirmResend] = useState(false);
  const state = read?.status === 'ready' ? read.value : undefined;
  const approval = state?.pendingApproval;
  const nextCursor = state?.nextCursor;
  const selected = state?.versions.find(
    version => version.id === selection && version.id !== state.deploymentId
  );
  const stale = state && (state.draftRevision !== revision || state.draftName !== draftName);
  const alreadyActive = state?.activeRevision === revision && state.name === draftName;

  const refresh = useCallback(
    async (before?: string, signal?: AbortSignal) => {
      const url = before ? endpoint + '?before=' + encodeURIComponent(before) : endpoint;
      try {
        const timeout = AbortSignal.timeout(5000);
        const response = await fetch(url, {
          cache: 'no-store',
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
        if (response.ok) {
          const value = (await response.json()) as DeploymentOverview;
          setRead(previous => ({
            status: 'ready',
            value:
              before && previous?.status === 'ready'
                ? {
                    ...value,
                    versions: [
                      ...new Map(
                        [...previous.value.versions, ...value.versions].map(version => [
                          version.id,
                          version,
                        ])
                      ).values(),
                    ],
                  }
                : value,
          }));
        } else {
          setRead({
            status:
              response.status === 401
                ? 'signed-out'
                : response.status === 404
                  ? 'missing'
                  : 'unavailable',
          });
        }
      } catch {
        if (!signal?.aborted) setRead({ status: 'unavailable' });
      }
    },
    [endpoint]
  );

  useEffect(() => {
    if (initial) return;
    const controller = new AbortController();
    void refresh(undefined, controller.signal);
    return () => controller.abort();
  }, [initial, refresh]);

  async function reload(before?: string) {
    if (busy) return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await refresh(before);
    } finally {
      setBusy(false);
    }
  }

  async function mutate(path: string, body: object, success: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(endpoint + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10000),
      });
      if (response.ok) {
        setNotice(success);
        setSelection('');
      } else {
        const failure = (await response.json()) as { error?: string; message?: string };
        if (response.status === 401) setError('Your session expired. Sign in again to continue.');
        else if (failure.error === 'INVALID_GRAPH')
          setError(failure.message ?? 'The graph could not be compiled for deployment.');
        else if (failure.error === 'APPROVAL_UNAVAILABLE')
          setError('The approval expired or the draft changed. Review it again.');
        else if (response.status === 409)
          setError('The active deployment or tool name changed. Review the refreshed status.');
        else if (response.status === 404 && path === '/approvals')
          setError('This revision could not be approved. Check the current draft.');
        else setError('The deployment update failed.');
      }
    } catch {
      setError(
        'The deployment update couldn’t be confirmed. Check the current status before retrying.'
      );
    } finally {
      await refresh();
      setBusy(false);
    }
  }

  return (
    <section
      className="grid gap-4 border border-line bg-panel p-5"
      aria-labelledby="deployment-heading"
      aria-busy={busy || !read}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="deployment-heading" className="text-lg font-semibold tracking-tight">
          Publish capability
          <StudioHelp topic="Publish a revision">
            Save and test the graph, approve the saved revision, then publish it. Users with run
            permission can call the published version.
          </StudioHelp>
        </h2>
        <button
          className="studio-button"
          type="button"
          disabled={busy || !read}
          onClick={() => void reload()}
        >
          Refresh status
        </button>
      </div>
      {state ? (
        <>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="studio-meta text-muted">Draft under review</dt>
              <dd className="mt-1 break-all font-mono">
                {draftName} · r{revision}
              </dd>
            </div>
            <div>
              <dt className="studio-meta text-muted">Published version</dt>
              <dd className="mt-1 break-all font-mono">
                {state.deploymentId
                  ? `${state.name} · r${state.activeRevision}`
                  : 'Not yet published'}
              </dd>
            </div>
          </dl>
          {state.reviewRequest && !stale && !alreadyActive && (
            <p className="text-sm text-muted">An agent requested review of this saved revision.</p>
          )}
          {httpsRequests.length > 0 && !stale && !draftBusy && (
            <div className="grid gap-2 border-t border-line pt-4 text-sm">
              <h3 className="font-semibold">HTTPS destinations in this revision</h3>
              {httpsRequests.map((request, index) => (
                <p key={index} className="break-all font-mono">
                  {request.method} {request.url}
                </p>
              ))}
              <p className="text-muted">
                Run the saved draft with representative inputs before approval. Public reads follow
                project policy. Protected requests require a reusable approved connection, checked
                during every invocation.
              </p>
            </div>
          )}
          {(resend || state.activeResend) && (
            <ResendAccess endpoint={endpoint.replace(/\/deployments$/, '/resend-grants')} />
          )}
          {resend && !stale && !draftBusy && (
            <div className="space-y-3 border-t border-line pt-4 text-sm">
              <h3 className="font-semibold">Resend send policy</h3>
              <dl className="grid gap-3 break-words sm:grid-cols-2">
                <div>
                  <dt className="text-muted">Sender</dt>
                  <dd>{resend.sender || 'Missing'}</dd>
                </div>
                <div>
                  <dt className="text-muted">Project credential ID</dt>
                  <dd className="font-mono">{resend.credentialId || 'Missing'}</dd>
                </div>
                <div>
                  <dt className="text-muted">Allowed recipients</dt>
                  <dd>{resend.recipients.join(', ') || 'None'}</dd>
                </div>
              </dl>
              {!approval && !alreadyActive && (
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={confirmResend}
                    onChange={event => setConfirmResend(event.target.checked)}
                  />
                  Approve this send policy for revision {revision}
                </label>
              )}
            </div>
          )}
          {stale ? (
            <div className="grid gap-2 text-sm text-muted">
              <p>The draft changed while this page was open.</p>
              <button
                type="button"
                className="studio-button justify-self-start"
                onClick={() => window.location.reload()}
              >
                Review latest draft
              </button>
            </div>
          ) : draftInvalid ? (
            <p className="text-sm text-error">
              Resolve graph issues before approving or publishing this revision.
            </p>
          ) : draftBusy ? (
            <p className="text-sm text-muted">
              Review the saved revision once the editor is ready.
            </p>
          ) : (
            !alreadyActive && (
              <div className="flex flex-wrap items-center gap-3">
                {approval ? (
                  <>
                    <button
                      type="button"
                      className="studio-action"
                      disabled={busy}
                      onClick={() =>
                        void mutate(
                          '',
                          {
                            approvalId: approval.id,
                            expectedDeploymentId: state.deploymentId,
                          },
                          `Published revision ${revision}.`
                        )
                      }
                    >
                      Publish approved revision
                    </button>
                    <p className="text-xs text-muted">
                      Approval expires at{' '}
                      <time dateTime={approval.expiresAt}>
                        {new Date(approval.expiresAt).toISOString().slice(11, 16)} UTC
                      </time>
                    </p>
                  </>
                ) : (
                  <button
                    type="button"
                    className="studio-action"
                    disabled={busy || Boolean(resend && !confirmResend)}
                    onClick={() =>
                      void mutate(
                        '/approvals',
                        {
                          revision,
                          name: draftName,
                          ...(resend ? { confirmResend: true } : {}),
                        },
                        `Revision ${revision} was approved.`
                      )
                    }
                  >
                    Approve revision {revision} for publishing
                  </button>
                )}
              </div>
            )
          )}
          {alreadyActive && !draftBusy && (
            <p className="text-sm text-accent">Revision {revision} is published.</p>
          )}
          {projectId && (
            <div>
              <Link
                className="mt-2 inline-block text-sm underline"
                href={`/studio/projects/${projectId}#mcp-permissions`}
              >
                Connect an agent or manage permissions
              </Link>
            </div>
          )}
          {state.versions.length > 0 && (
            <details className="border-t border-line pt-3">
              <summary className="cursor-pointer text-sm">Publishing history and rollback</summary>
              <StudioHelp topic="Restore a published revision">
                Select a previously published revision and confirm Roll back to make that version
                active again.
              </StudioHelp>
              <label className="grid gap-2 text-sm">
                Previously published version
                <select
                  className="studio-field font-mono"
                  disabled={busy}
                  value={selected?.id ?? ''}
                  onChange={event => setSelection(event.target.value)}
                >
                  <option value="">Select a rollback target</option>
                  {state.versions.map(version => (
                    <option
                      key={version.id}
                      value={version.id}
                      disabled={version.id === state.deploymentId}
                    >
                      {version.name} · r{version.revision} ·{' '}
                      {new Date(version.publishedAt).toISOString().slice(0, 16).replace('T', ' ')}{' '}
                      UTC{version.id === state.deploymentId ? ' · active' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="studio-button"
                  disabled={busy || !selected || !state.deploymentId}
                  onClick={() => {
                    if (
                      !selected ||
                      !state.deploymentId ||
                      !window.confirm(`Restore ${selected.name}, revision ${selected.revision}?`)
                    )
                      return;
                    void mutate(
                      '/rollback',
                      {
                        deploymentId: selected.id,
                        expectedDeploymentId: state.deploymentId,
                      },
                      `Restored ${selected.name}, revision ${selected.revision}.`
                    );
                  }}
                >
                  Roll back
                </button>
                {nextCursor && (
                  <button
                    type="button"
                    className="studio-button"
                    disabled={busy}
                    onClick={() => void reload(nextCursor)}
                  >
                    Load older versions
                  </button>
                )}
              </div>
            </details>
          )}
        </>
      ) : (
        <p className="text-sm text-muted">
          {!read
            ? 'Loading deployment status…'
            : read.status === 'missing'
              ? 'Deployment controls are available to project owners.'
              : read.status === 'signed-out'
                ? 'Sign in again to manage deployments.'
                : 'Deployment status is unavailable.'}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm text-accent">
          {notice}
        </p>
      )}
    </section>
  );
}
