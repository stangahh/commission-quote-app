import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { SCENARIO_HEADER, createScenarioResolver, isScenario, type ScenarioTimings } from './scenarios.ts';

export type EdgeConfig = {
  apiKey: string;
  upstreamUrl: string;
  failureRate: number;
  latencyMsMax: number;
} & ScenarioTimings;

// Placeholder origin for parsing request targets. Only origin-form targets ("/path?query")
// resolve to it; absolute-form ("http://other/x") and protocol-relative ("//other/x") targets
// resolve to some other origin and are never routed.
const LOCAL_ORIGIN = 'http://edge.invalid';

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function sendError(res: http.ServerResponse, status: number, code: string, message: string): void {
  sendJson(res, status, { code, message });
}

function hasValidKey(header: string | string[] | undefined, expected: Buffer): boolean {
  if (typeof header !== 'string') return false;
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// Strips host and hop-by-hop headers, in both directions.
function forwardableHeaders(headers: http.IncomingHttpHeaders): http.OutgoingHttpHeaders {
  const named = new Set(
    String(headers.connection ?? '')
      .split(',')
      .map((token) => token.trim().toLowerCase()),
  );
  const out: http.OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    // Node sets host for the upstream itself.
    if (name === 'host' || HOP_BY_HOP.has(name) || name.startsWith('proxy-') || named.has(name)) continue;
    // The scenario header is for this mock only; the upstream never needs to see it.
    if (name === SCENARIO_HEADER) continue;
    // api-key is deliberately kept: the Specmatic mock enforces the spec's security scheme,
    // so the header must be present upstream. The target host is fixed, so it only goes there.
    out[name] = value;
  }
  return out;
}

function sendEmpty(res: http.ServerResponse, status: number): void {
  res.writeHead(status);
  res.end();
}

// Waits `ms`, resolving false early if the client goes away first (the response closes
// before it was ended), so the caller can skip proxying and never write to a dead socket.
async function waitWhileConnected(res: http.ServerResponse, ms: number): Promise<boolean> {
  if (res.closed) return false;
  const aborted = new AbortController();
  const onClose = (): void => {
    if (!res.writableEnded) aborted.abort();
  };
  res.on('close', onClose);
  try {
    await sleep(ms, undefined, { signal: aborted.signal });
    return true;
  } catch {
    return false;
  } finally {
    res.off('close', onClose);
  }
}

export function createEdge(config: EdgeConfig, random: () => number = Math.random): http.Server {
  const expectedKey = Buffer.from(config.apiKey);
  const resolveScenario = createScenarioResolver(config);

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const raw = req.url ?? '/';
    if (!URL.canParse(raw, LOCAL_ORIGIN)) {
      req.resume();
      sendError(res, 400, 'INVALID_REQUEST', 'Request target could not be parsed');
      return;
    }
    const url = new URL(raw, LOCAL_ORIGIN);
    const route = url.origin === LOCAL_ORIGIN ? `${req.method} ${url.pathname}` : '';

    if (route === 'GET /healthz') {
      req.resume();
      sendJson(res, 200, { status: 'ok' });
      return;
    }

    if (route !== 'POST /quotes') {
      req.resume();
      sendError(res, 404, 'NOT_FOUND', 'No such route');
      return;
    }

    const scenario = req.headers[SCENARIO_HEADER];
    if (scenario !== undefined && !isScenario(scenario)) {
      req.resume();
      sendError(res, 400, 'INVALID_REQUEST', `Unknown ${SCENARIO_HEADER} "${String(scenario)}"`);
      return;
    }

    // The unauthorized scenario answers exactly as a bad key would, even with a good one.
    if (scenario === 'unauthorized' || !hasValidKey(req.headers['api-key'], expectedKey)) {
      // Drain the unread body so the keep-alive socket stays usable.
      req.resume();
      sendError(res, 401, 'UNAUTHORIZED', 'Missing or invalid api-key header');
      return;
    }

    if (scenario !== undefined) {
      // Scenario requests are deterministic: no random latency and no random failure.
      const requestId = req.headers['x-request-id'];
      const decision = resolveScenario(scenario, typeof requestId === 'string' ? requestId : undefined);
      if (decision.kind === 'respond') {
        req.resume();
        if (decision.body === undefined) sendEmpty(res, decision.status);
        else sendJson(res, decision.status, decision.body);
        return;
      }
      if (decision.delayMs > 0 && !(await waitWhileConnected(res, decision.delayMs))) {
        // The client gave up while we waited (the timeout scenario): don't proxy.
        req.resume();
        return;
      }
    } else {
      if (config.latencyMsMax > 0) {
        await sleep(Math.floor(random() * config.latencyMsMax));
      }

      if (random() < config.failureRate) {
        req.resume();
        sendError(res, 503, 'SERVICE_UNAVAILABLE', 'Simulated vendor outage, please retry');
        return;
      }
    }

    // Start from the configured upstream and set only path and query, so the request can never
    // change the host. A base path on UPSTREAM_URL is replaced, not joined.
    const target = new URL(config.upstreamUrl);
    target.pathname = url.pathname;
    target.search = url.search;

    const upstreamReq = http.request(
      target,
      { method: req.method, headers: forwardableHeaders(req.headers) },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode ?? 502, forwardableHeaders(upstreamRes.headers));
        upstreamRes.pipe(res);
      },
    );

    upstreamReq.on('error', () => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      sendError(res, 502, 'UPSTREAM_UNAVAILABLE', 'Vendor upstream is unreachable');
    });

    req.pipe(upstreamReq);
  }

  return http.createServer((req, res) => {
    // Any unexpected throw becomes a 500 (or a dropped socket mid-response), never an
    // unhandled rejection that would take the process down.
    handle(req, res).catch(() => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      req.resume();
      sendError(res, 500, 'INTERNAL_ERROR', 'Unexpected error in vendor-edge');
    });
  });
}
