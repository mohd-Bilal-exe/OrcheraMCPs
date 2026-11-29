'use client';

import { SignOut } from '@phosphor-icons/react';
import { useState } from 'react';

export function SignOutButton() {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function signOut() {
    setPending(true);
    setFailed(false);
    try {
      const response = await fetch('/api/auth/logout', {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      });
      if (response.type !== 'opaqueredirect' && !response.ok) throw new Error('Sign-out failed');
      window.location.replace('/studio');
    } catch {
      setFailed(true);
      setPending(false);
    }
  }

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        className="studio-button whitespace-nowrap"
        disabled={pending}
        onClick={signOut}
      >
        <SignOut size={16} aria-hidden="true" /> {pending ? 'Signing out…' : 'Sign out'}
      </button>
      {failed && (
        <p
          role="alert"
          className="absolute top-full right-0 mt-2 w-max max-w-54 border border-line bg-panel p-2 text-xs text-error"
        >
          Couldn’t sign out. Try again.
        </p>
      )}
    </div>
  );
}
