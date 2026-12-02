'use client';

import { useState } from 'react';
import { Collection } from './collection';
import { CreateItem } from './create-item';
import type { Capability } from './data';
import { ExternalMcpTools } from './external-mcp-tools';

export function ProjectTools({
  projectId,
  capabilities,
  upstreamUrls,
}: {
  projectId: string;
  capabilities: Capability[];
  upstreamUrls: string[] | undefined;
}) {
  const [pin, setPin] = useState('');
  return (
    <>
      <div className="mt-7 grid items-start gap-5 md:grid-cols-[minmax(0,1fr)_minmax(16rem,0.47fr)] xl:gap-8">
        <Collection kind="capabilities" items={capabilities} projectId={projectId} />
        <CreateItem projectId={projectId} toolPin={{ value: pin, set: setPin }} />
      </div>
      {upstreamUrls && (
        <ExternalMcpTools
          projectId={projectId}
          urls={upstreamUrls}
          choosePin={id => {
            setPin(id);
            document.getElementById('capability-title')?.focus();
          }}
        />
      )}
    </>
  );
}
