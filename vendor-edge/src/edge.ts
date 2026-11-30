import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

export type EdgeConfig = {
  apiKey: string;
  upstreamUrl: string;
  failureRate: number;
  latencyMsMax: number;
};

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

export function createEdge(config: EdgeConfig, random: () => number = Math.random): http.Server {
  const expectedKey = Buffer.from(config.apiKey);

  return http.createServer(async (req, res) => {
    const url = req.url ?? '/';

    if (req.method === 'GET' && new URL(url, 'http://edge').pathname === '/healthz') {
      req.resume();
      sendJson(res, 200, { status: 'ok' });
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

    // UPSTREAM_URL is host-only by default, so resolving the incoming path against it is enough.
    // A base path on UPSTREAM_URL would be replaced, not joined.
    const target = new URL(url, config.upstreamUrl);
    const headers = { ...req.headers };
    delete headers.host; // let Node set the upstream host

    const upstreamReq = http.request(target, { method: req.method, headers }, (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
      upstreamRes.pipe(res);
    });

    upstreamReq.on('error', () => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      sendError(res, 502, 'UPSTREAM_UNAVAILABLE', 'Vendor upstream is unreachable');
    });

    req.pipe(upstreamReq);
  });
}
