import { spawn } from 'node:child_process';
import { access, mkdtemp, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { starterGraph } from '../frontend/app/studio/editor/model.ts';

const chromePath = process.env.ORCHERA_BENCHMARK_CHROME;
if (!chromePath) throw new Error('Set ORCHERA_BENCHMARK_CHROME to the Chrome executable');
await access(chromePath);
const workdir = fileURLToPath(new URL('..', import.meta.url));
const temporaryDirectory = await realpath(tmpdir());
const profile = await mkdtemp(join(temporaryDirectory, 'orchera-browser-bench-'));
const graph = starterGraph('benchmark');
// Exercise selection in a denser graph than the starter while keeping the fixture read-only.
graph.nodes = [
  ...graph.nodes,
  ...Array.from({ length: 237 }, (_, index) => ({
    id: 'node-' + index,
    type: 'arithmetic',
    operation: 'add',
    specVersion: 1,
    config: {},
  })),
];
const responses = new Map([
  ['/api/projects', [{ id: 'project', name: 'Benchmark project' }]],
  [
    '/api/projects/project/capabilities',
    [{ id: graph.id, name: 'benchmark', title: 'Benchmark', headRevision: 1 }],
  ],
  [
    '/api/projects/project/capabilities/benchmark/revisions/1',
    { graph, revision: 1, externalMcpPinId: null },
  ],
]);
const control = createServer((request, reply) => {
  const response = responses.get(request.url);
  if (request.method !== 'GET' || !response) {
    reply.writeHead(404).end();
    return;
  }
  reply.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(response));
});
const children = [];
let socket;

async function until(probe, name, timeout = 15_000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try {
      if (await probe()) return;
    } catch {
      // The HTTP and DevTools endpoints can take a moment to start.
    }
    await delay(50);
  }
  throw new Error(`Timed out waiting for ${name}`);
}

try {
  await new Promise((resolve, reject) => {
    control.once('error', reject).listen(3001, '127.0.0.1', resolve);
  });
  const frontend = join(workdir, 'frontend');
  children.push(
    spawn(
      process.execPath,
      [
        join(frontend, 'node_modules/next/dist/bin/next'),
        'start',
        '--hostname',
        '127.0.0.1',
        '--port',
        '3192',
      ],
      { cwd: frontend, stdio: 'inherit', windowsHide: true }
    )
  );
  const chrome = spawn(
    chromePath,
    [
      '--headless=new',
      '--no-first-run',
      '--remote-debugging-port=0',
      '--user-data-dir=' + profile,
      '--window-size=1280,900',
      'about:blank',
    ],
    { windowsHide: true }
  );
  children.push(chrome);
  let debug = '';
  chrome.stderr.setEncoding('utf8').on('data', chunk => {
    debug += chunk;
  });
  const base = 'http://127.0.0.1:3192';
  await until(async () => (await fetch(base)).ok, 'Next.js');
  await until(() => /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.test(debug), 'Chrome');
  const [, port] = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(debug);
  const tabs = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  socket = new WebSocket(tabs.find(tab => tab.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });

  let nextId = 0;
  const pending = new Map();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    pending.get(message.id)?.(message);
    pending.delete(message.id);
  };
  function command(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, message =>
        message.error ? reject(new Error(message.error.message)) : resolve(message.result)
      );
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(fn) {
    const outcome = await command('Runtime.evaluate', {
      expression: `(${fn})()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (outcome.exceptionDetails) {
      throw new Error(
        outcome.exceptionDetails.exception?.description ?? outcome.exceptionDetails.text
      );
    }
    return outcome.result.value;
  }

  await command('Page.navigate', { url: base + '/studio/projects/project/capabilities/benchmark' });
  await until(
    () => evaluate(() => globalThis.document.querySelectorAll('.react-flow__node').length === 240),
    'Studio canvas'
  );
  await until(
    () =>
      evaluate(() => {
        const button = [...globalThis.document.querySelectorAll('button')].find(
          item => item.textContent.trim() === 'Add node'
        );
        if (!button) return false;
        if (button.getAttribute('aria-expanded') !== 'true') button.click();
        return button.getAttribute('aria-expanded') === 'true';
      }),
    'Studio hydration'
  );
  await evaluate(() =>
    [...globalThis.document.querySelectorAll('button')]
      .find(item => item.textContent.trim() === 'Add node')
      .click()
  );
  await until(
    () =>
      evaluate(
        () =>
          [...globalThis.document.querySelectorAll('button')]
            .find(item => item.textContent.trim() === 'Add node')
            ?.getAttribute('aria-expanded') === 'false'
      ),
    'closed palette'
  );
  const timings = await evaluate(async () => {
    function change(element, predicate, action, trigger = () => element.click()) {
      return new Promise((resolve, reject) => {
        const start = performance.now();
        const observer = new globalThis.MutationObserver(() => {
          if (!predicate()) return;
          clearTimeout(timeout);
          observer.disconnect();
          resolve(performance.now() - start);
        });
        const timeout = setTimeout(() => {
          observer.disconnect();
          reject(new Error('Studio did not commit ' + action));
        }, 4000);
        observer.observe(element, { attributes: true, childList: true, subtree: true });
        trigger();
      });
    }
    function summary(samples) {
      const sorted = samples.slice(5).sort((left, right) => left - right);
      return { medianMs: sorted[10], p95Ms: sorted[19] };
    }
    const selection = [];
    const palette = [];
    const nodes = [...globalThis.document.querySelectorAll('.react-flow__node')];
    const nodePicker = () =>
      [...globalThis.document.querySelectorAll('select')].find(
        item => item.options.length === nodes.length
      );
    const settings = nodePicker().closest('fieldset');
    const button = [...globalThis.document.querySelectorAll('button')].find(
      item => item.textContent.trim() === 'Add node'
    );
    for (let index = 0; index < 26; index++) {
      palette.push(
        await change(
          button,
          () => button.getAttribute('aria-expanded') === 'true',
          'palette opening'
        )
      );
      await change(
        button,
        () => button.getAttribute('aria-expanded') === 'false',
        'palette closing'
      );
      const picker = nodePicker();
      const target = picker.options[(index % 2) + 1].value;
      selection.push(
        await change(
          settings,
          () => {
            const copyAction = [...settings.querySelectorAll('button')].some(
              button => button.textContent.trim() === 'Copy node'
            );
            return copyAction === (target === 'add');
          },
          'node settings for ' + target,
          () => {
            picker.value = target;
            picker.dispatchEvent(new Event('change', { bubbles: true }));
          }
        )
      );
    }
    return {
      samples: 21,
      nodes: nodes.length,
      selection: summary(selection),
      palette: summary(palette),
    };
  });
  console.log(timings);
} finally {
  socket?.close();
  control.closeAllConnections();
  control.close();
  for (const child of children) child.kill();
  const resolvedProfile = await realpath(profile);
  if (dirname(resolvedProfile) === temporaryDirectory) {
    await rm(resolvedProfile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}
