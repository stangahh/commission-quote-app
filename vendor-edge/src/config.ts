import type { EdgeConfig } from './edge.ts';

export type Config = EdgeConfig & { port: number };

type Env = Record<string, string | undefined>;

function readNumber(env: Env, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    throw new Error(`${name} must be a number, got "${raw}"`);
  }
  return value;
}

function readNonNegativeInt(env: Env, name: string, fallback: number): number {
  const value = readNumber(env, name, fallback);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${name} must be a non-negative integer, got ${value}`);
  }
  return value;
}

export function loadConfig(env: Env = process.env): Config {
  const apiKey = env.VENDOR_API_KEY ?? '';
  if (apiKey === '') {
    throw new Error('VENDOR_API_KEY is required (the key clients must send in the api-key header)');
  }

  const upstreamUrl = env.UPSTREAM_URL?.trim() || 'http://localhost:9000';
  let parsed: URL;
  try {
    parsed = new URL(upstreamUrl);
  } catch {
    throw new Error(`UPSTREAM_URL must be a valid URL, got "${upstreamUrl}"`);
  }
  if (parsed.protocol !== 'http:') {
    throw new Error(`UPSTREAM_URL must use http:, got "${parsed.protocol}"`);
  }

  const failureRate = readNumber(env, 'FAILURE_RATE', 0.2);
  if (failureRate < 0 || failureRate > 1) {
    throw new Error(`FAILURE_RATE must be between 0 and 1, got ${failureRate}`);
  }

  const latencyMsMax = readNumber(env, 'LATENCY_MS_MAX', 0);
  if (!Number.isInteger(latencyMsMax) || latencyMsMax < 0) {
    throw new Error(`LATENCY_MS_MAX must be a non-negative integer, got ${latencyMsMax}`);
  }

  const scenarioSlowMs = readNonNegativeInt(env, 'SCENARIO_SLOW_MS', 1500);
  const scenarioTimeoutMs = readNonNegativeInt(env, 'SCENARIO_TIMEOUT_MS', 10000);

  const port = readNumber(env, 'PORT', 8081);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`PORT must be an integer between 0 and 65535, got ${port}`);
  }

  return { apiKey, upstreamUrl, failureRate, latencyMsMax, scenarioSlowMs, scenarioTimeoutMs, port };
}
