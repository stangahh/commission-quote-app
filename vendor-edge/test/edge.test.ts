import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { createEdge, type EdgeConfig } from '../src/edge.ts';

type Seen = { method?: string; url?: string; headers: http.IncomingHttpHeaders; body: string };

const API_KEY = 'test-key-123';
// Small scenario delays keep the suite fast while still being measurable.
const SLOW_MS = 40;
const TIMEOUT_MS = 150;
const servers: http.Server[] = [];
let upstreamUrl = '';
let lastSeen: Seen | undefined;

// A function rather than `lastSeen = undefined` inline, so TypeScript doesn't narrow it to never.
function resetSeen(): void {
  lastSeen = undefined;
}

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
  const config: EdgeConfig = {
    apiKey: API_KEY,
    upstreamUrl,
    failureRate: 0,
    latencyMsMax: 0,
    scenarioSlowMs: SLOW_MS,
    scenarioTimeoutMs: TIMEOUT_MS,
    ...overrides,
  };
  return listen(createEdge(config, random));
}

// Sends a raw request so the target reaches the edge byte for byte (fetch and http.request
// normalise paths). `head` is the request line plus header lines, without the blank line.
// write, not end: a half-closed socket is torn down before an async (proxied) reply.
function rawRequest(baseUrl: string, head: string[]): Promise<{ status: number; body: string }> {
  const { hostname, port } = new URL(baseUrl);
  const request = [...head, 'Connection: close', 'Content-Length: 0', '', ''].join('\r\n');
  return new Promise((resolve, reject) => {
    const socket = net.connect(Number(port), hostname, () => socket.write(request));
    let data = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => (data += chunk));
    socket.on('error', reject);
    socket.on('end', () => {
      const status = Number(data.split(' ')[1]);
      resolve({ status, body: data.slice(data.indexOf('\r\n\r\n') + 4) });
    });
  });
}

function postQuotes(edge: string, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${edge}/quotes`, { method: 'POST', headers });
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
    const res = await postQuotes(edge);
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
      const res = await postQuotes(edge, { 'api-key': key });
      assert.equal(res.status, 401, `key ${key}`);
      assert.equal(((await res.json()) as { code: string }).code, 'UNAUTHORIZED');
    }
  });

  it('returns 503 when the simulated failure triggers', async () => {
    const edge = await startEdge({ failureRate: 1 });
    const res = await postQuotes(edge, { 'api-key': API_KEY });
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
    const res = await postQuotes(edge, { 'api-key': API_KEY });
    assert.equal(res.status, 502);
    assert.equal(((await res.json()) as { code: string }).code, 'UPSTREAM_UNAVAILABLE');
  });

  it('adds latency when LATENCY_MS_MAX is set', async () => {
    const edge = await startEdge({ latencyMsMax: 50 }, () => 0.99);
    const started = performance.now();
    const res = await postQuotes(edge, { 'api-key': API_KEY });
    await res.arrayBuffer();
    assert.equal(res.status, 201);
    assert.ok(performance.now() - started >= 45, 'expected roughly 49ms of added latency');
  });

  it('returns 400 for an unparseable target and stays up', async () => {
    const edge = await startEdge();
    const res = await rawRequest(edge, ['GET //x:99999/ HTTP/1.1', 'Host: edge']);
    assert.equal(res.status, 400);
    assert.deepEqual(JSON.parse(res.body), { code: 'INVALID_REQUEST', message: 'Request target could not be parsed' });

    const health = await fetch(`${edge}/healthz`);
    assert.equal(health.status, 200);
  });

  describe('never proxies to a host taken from the request', () => {
    let attackerHost = '';
    let attackerHits = 0;

    before(async () => {
      const attacker = http.createServer((req, res) => {
        attackerHits++;
        req.resume();
        res.end();
      });
      attackerHost = new URL(await listen(attacker)).host;
    });

    for (const [form, target] of [
      ['absolute-form', () => `http://${attackerHost}/quotes`],
      ['protocol-relative', () => `//${attackerHost}/quotes`],
    ] as const) {
      it(`returns 404 for a ${form} target with a valid key`, async () => {
        const edge = await startEdge();
        resetSeen();
        const res = await rawRequest(edge, [`POST ${target()} HTTP/1.1`, 'Host: edge', `api-key: ${API_KEY}`]);
        assert.equal(res.status, 404);
        assert.equal(JSON.parse(res.body).code, 'NOT_FOUND');
        assert.equal(attackerHits, 0, 'attacker must receive nothing');
        assert.equal(lastSeen, undefined, 'upstream must receive nothing either');
      });
    }
  });

  it('returns 404 for an unknown path, before checking the key', async () => {
    const edge = await startEdge();
    const res = await fetch(`${edge}/admin`, { method: 'POST' });
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { code: 'NOT_FOUND', message: 'No such route' });
  });

  it('returns 404 for GET /quotes', async () => {
    const edge = await startEdge();
    const res = await fetch(`${edge}/quotes`, { headers: { 'api-key': API_KEY } });
    assert.equal(res.status, 404);
    assert.equal(((await res.json()) as { code: string }).code, 'NOT_FOUND');
  });

  it('does not forward hop-by-hop headers or headers named in Connection', async () => {
    const edge = await startEdge();
    resetSeen();
    const res = await rawRequest(edge, [
      'POST /quotes HTTP/1.1',
      'Host: edge',
      `api-key: ${API_KEY}`,
      'Keep-Alive: timeout=5',
      'TE: trailers',
      'Trailer: x-checksum',
      'Upgrade: websocket',
      'Proxy-Authorization: Basic c2VjcmV0',
      'X-Private: drop-me',
      'X-Kept: keep-me',
      'Connection: x-private',
    ]);
    assert.equal(res.status, 201);
    assert.ok(lastSeen);
    for (const name of ['keep-alive', 'te', 'trailer', 'upgrade', 'proxy-authorization', 'x-private']) {
      assert.equal(lastSeen.headers[name], undefined, `${name} must not be forwarded`);
    }
    assert.equal(lastSeen.headers['x-kept'], 'keep-me');
    assert.equal(lastSeen.headers['api-key'], API_KEY);
    assert.equal(lastSeen.headers.host, new URL(upstreamUrl).host);
  });

  describe('x-mock-scenario', () => {
    function scenario(edge: string, name: string, extra: Record<string, string> = {}): Promise<Response> {
      return postQuotes(edge, { 'api-key': API_KEY, 'x-mock-scenario': name, ...extra });
    }

    const canned: [string, number, unknown][] = [
      ['unavailable', 503, { code: 'SERVICE_UNAVAILABLE', message: 'Simulated vendor outage, please retry' }],
      ['server-error', 500, { code: 'INTERNAL_ERROR', message: 'Simulated vendor internal error' }],
      ['unauthorized', 401, { code: 'UNAUTHORIZED', message: 'Missing or invalid api-key header' }],
      ['rejected', 400, { code: 'INVALID_REQUEST', message: 'Simulated vendor validation failure' }],
      ['bad-response', 200, { quoteId: 'not-a-uuid', commissionRate: 'high' }],
    ];
    for (const [name, status, body] of canned) {
      it(`${name} returns ${status} without touching the upstream`, async () => {
        const edge = await startEdge();
        resetSeen();
        const res = await scenario(edge, name);
        assert.equal(res.status, status);
        assert.match(res.headers.get('content-type') ?? '', /application\/json/);
        assert.deepEqual(await res.json(), body);
        assert.equal(lastSeen, undefined);
      });
    }

    it('unavailable returns 503 every time', async () => {
      const edge = await startEdge();
      for (let i = 0; i < 3; i++) {
        const res = await scenario(edge, 'unavailable', { 'x-request-id': 'same' });
        await res.arrayBuffer();
        assert.equal(res.status, 503);
      }
    });

    it('empty-response returns 204 with no body', async () => {
      const edge = await startEdge();
      const res = await scenario(edge, 'empty-response');
      assert.equal(res.status, 204);
      assert.equal(await res.text(), '');
    });

    it('slow waits SCENARIO_SLOW_MS then proxies, without forwarding the scenario header', async () => {
      const edge = await startEdge();
      resetSeen();
      const started = performance.now();
      const res = await scenario(edge, 'slow');
      assert.equal(res.status, 201);
      assert.deepEqual(await res.json(), { id: 'q-1' });
      assert.ok(performance.now() - started >= SLOW_MS - 5, `expected about ${SLOW_MS}ms of delay`);
      assert.ok(lastSeen);
      assert.equal(lastSeen.headers['x-mock-scenario'], undefined);
    });

    it('timeout waits SCENARIO_TIMEOUT_MS then proxies', async () => {
      const edge = await startEdge();
      const started = performance.now();
      const res = await scenario(edge, 'timeout');
      assert.equal(res.status, 201);
      assert.deepEqual(await res.json(), { id: 'q-1' });
      assert.ok(performance.now() - started >= TIMEOUT_MS - 5, `expected about ${TIMEOUT_MS}ms of delay`);
    });

    it('timeout sends nothing upstream when the client disconnects while waiting', async () => {
      const edge = await startEdge();
      resetSeen();
      const { hostname, port } = new URL(edge);
      const request = [
        'POST /quotes HTTP/1.1',
        'Host: edge',
        `api-key: ${API_KEY}`,
        'x-mock-scenario: timeout',
        'Content-Length: 0',
        '',
        '',
      ].join('\r\n');
      await new Promise<void>((resolve, reject) => {
        const socket = net.connect(Number(port), hostname, () => {
          socket.write(request);
          setTimeout(() => {
            socket.destroy();
            resolve();
          }, 20);
        });
        socket.on('error', reject);
      });
      await new Promise((resolve) => setTimeout(resolve, TIMEOUT_MS + 100));
      assert.equal(lastSeen, undefined, 'upstream must receive nothing');

      const health = await fetch(`${edge}/healthz`);
      assert.equal(health.status, 200);
    });

    it('flaky-once fails the first attempt per x-request-id and proxies the retry', async () => {
      const edge = await startEdge();
      const first = await scenario(edge, 'flaky-once', { 'x-request-id': 'req-a' });
      assert.equal(first.status, 503);
      assert.deepEqual(await first.json(), {
        code: 'SERVICE_UNAVAILABLE',
        message: 'Simulated vendor outage, please retry',
      });

      const retry = await scenario(edge, 'flaky-once', { 'x-request-id': 'req-a' });
      assert.equal(retry.status, 201);
      assert.deepEqual(await retry.json(), { id: 'q-1' });

      const other = await scenario(edge, 'flaky-once', { 'x-request-id': 'req-b' });
      await other.arrayBuffer();
      assert.equal(other.status, 503);

      // The id is forgotten after its retry, so a third use starts the cycle again.
      const again = await scenario(edge, 'flaky-once', { 'x-request-id': 'req-a' });
      await again.arrayBuffer();
      assert.equal(again.status, 503);
    });

    it('flaky-once without x-request-id returns 400', async () => {
      const edge = await startEdge();
      const res = await scenario(edge, 'flaky-once');
      assert.equal(res.status, 400);
      assert.equal(((await res.json()) as { code: string }).code, 'INVALID_REQUEST');
    });

    it('returns 400 for an unknown scenario', async () => {
      const edge = await startEdge();
      resetSeen();
      const res = await scenario(edge, 'explode');
      assert.equal(res.status, 400);
      assert.deepEqual(await res.json(), {
        code: 'INVALID_REQUEST',
        message: 'Unknown x-mock-scenario "explode"',
      });
      assert.equal(lastSeen, undefined);
    });

    it('still requires a valid key for every other scenario', async () => {
      const edge = await startEdge();
      for (const name of ['slow', 'flaky-once', 'unavailable', 'server-error', 'rejected', 'bad-response', 'empty-response', 'timeout']) {
        const res = await postQuotes(edge, { 'api-key': 'wrong', 'x-mock-scenario': name, 'x-request-id': 'k' });
        assert.equal(res.status, 401, name);
        assert.equal(((await res.json()) as { code: string }).code, 'UNAUTHORIZED', name);
      }
    });

    it('skips random latency and random failure', async () => {
      // failureRate 1 would fail every plain request, and latencyMsMax would add up to 10s.
      const edge = await startEdge({ failureRate: 1, latencyMsMax: 10_000 }, () => 0.99);
      const started = performance.now();
      const res = await scenario(edge, 'slow');
      assert.equal(res.status, 201, 'proxied success (the stub upstream answers 201)');
      await res.arrayBuffer();
      assert.ok(performance.now() - started < 2000, 'random latency must be skipped');
    });
  });
});
