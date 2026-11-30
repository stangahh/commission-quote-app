import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

export type EdgeConfig = {
  apiKey: string;
  upstreamUrl: string;
  failureRate: number;
  latencyMsMax: number;
};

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
    // api-key is deliberately kept: the Specmatic mock enforces the spec's security scheme,
    // so the header must be present upstream. The target host is fixed, so it only goes there.
    out[name] = value;
  }
  return out;
}

export function createEdge(config: EdgeConfig, random: () => number = Math.random): http.Server {
  const expectedKey = Buffer.from(config.apiKey);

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

    if (!hasValidKey(req.headers['api-key'], expectedKey)) {
      // Drain the unread body so the keep-alive socket stays usable.
      req.resume();
      sendError(res, 401, 'UNAUTHORIZED', 'Missing or invalid api-key header');
      return;
    }

    if (config.latencyMsMax > 0) {
      await sleep(Math.floor(random() * config.latencyMsMax));
    }

    if (random() < config.failureRate) {
      req.resume();
      sendError(res, 503, 'SERVICE_UNAVAILABLE', 'Simulated vendor outage, please retry');
      return;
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
