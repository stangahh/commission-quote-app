import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createEdge, type EdgeConfig } from '../src/edge.ts';

type Seen = { method?: string; url?: string; headers: http.IncomingHttpHeaders; body: string };

const API_KEY = 'test-key-123';
const servers: http.Server[] = [];
let upstreamUrl = '';
let lastSeen: Seen | undefined;

function listen(server: http.Server): Promise<string> {
  servers.push(server);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve(`http://127.0.0.1:${port}`);
    });
  });
}

async function startEdge(overrides: Partial<EdgeConfig> = {}, random = () => 0.5): Promise<string> {
  const config: EdgeConfig = { apiKey: API_KEY, upstreamUrl, failureRate: 0, latencyMsMax: 0, ...overrides };
  return listen(createEdge(config, random));
}

before(async () => {
  const upstream = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => (body += chunk));
    req.on('end', () => {
      lastSeen = { method: req.method, url: req.url, headers: req.headers, body };
      res.writeHead(201, { 'content-type': 'application/json', 'x-upstream': 'stub' });
      res.end(JSON.stringify({ id: 'q-1' }));
    });
  });
  upstreamUrl = await listen(upstream);
});

after(() => {
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
});

describe('vendor-edge', () => {
  it('serves /healthz without a key', async () => {
    const edge = await startEdge();
    const res = await fetch(`${edge}/healthz`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: 'ok' });
  });

  it('returns 401 when the api-key header is missing', async () => {
    const edge = await startEdge();
    const res = await fetch(`${edge}/quotes`);
    assert.equal(res.status, 401);
    assert.match(res.headers.get('content-type') ?? '', /application\/json/);
    assert.deepEqual(await res.json(), {
      code: 'UNAUTHORIZED',
      message: 'Missing or invalid api-key header',
    });
  });

  it('returns 401 for a wrong key of the same and of a different length', async () => {
    const edge = await startEdge();
    for (const key of ['test-key-999', 'nope']) {
      const res = await fetch(`${edge}/quotes`, { headers: { 'api-key': key } });
      assert.equal(res.status, 401, `key ${key}`);
      assert.equal(((await res.json()) as { code: string }).code, 'UNAUTHORIZED');
    }
  });

  it('returns 503 when the simulated failure triggers', async () => {
    const edge = await startEdge({ failureRate: 1 });
    const res = await fetch(`${edge}/quotes`, { headers: { 'api-key': API_KEY } });
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), {
      code: 'SERVICE_UNAVAILABLE',
      message: 'Simulated vendor outage, please retry',
    });
  });

  it('proxies method, path, query, headers and body to the upstream', async () => {
    const edge = await startEdge({ failureRate: 0 });
    const res = await fetch(`${edge}/quotes?x=1`, {
      method: 'POST',
      headers: { 'api-key': API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ amount: 100 }),
    });
    assert.equal(res.status, 201);
    assert.equal(res.headers.get('x-upstream'), 'stub');
    assert.deepEqual(await res.json(), { id: 'q-1' });

    assert.ok(lastSeen);
    assert.equal(lastSeen.method, 'POST');
    assert.equal(lastSeen.url, '/quotes?x=1');
    assert.equal(lastSeen.headers['api-key'], API_KEY);
    assert.equal(lastSeen.headers.host, new URL(upstreamUrl).host);
    assert.deepEqual(JSON.parse(lastSeen.body), { amount: 100 });
  });

  it('returns 502 when the upstream is unreachable', async () => {
    const closed = http.createServer();
    const deadUrl = await listen(closed);
    await new Promise<void>((resolve) => closed.close(() => resolve()));

    const edge = await startEdge({ upstreamUrl: deadUrl });
    const res = await fetch(`${edge}/quotes`, { headers: { 'api-key': API_KEY } });
    assert.equal(res.status, 502);
    assert.equal(((await res.json()) as { code: string }).code, 'UPSTREAM_UNAVAILABLE');
  });

  it('adds latency when LATENCY_MS_MAX is set', async () => {
    const edge = await startEdge({ latencyMsMax: 50 }, () => 0.99);
    const started = performance.now();
    const res = await fetch(`${edge}/quotes`, { headers: { 'api-key': API_KEY } });
    await res.arrayBuffer();
    assert.equal(res.status, 201);
    assert.ok(performance.now() - started >= 45, 'expected roughly 49ms of added latency');
  });
});
