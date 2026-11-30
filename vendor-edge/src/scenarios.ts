// Deterministic vendor scenarios, chosen per request with the x-mock-scenario header.
// Keep this list in step with VENDOR_SCENARIOS in web/src/lib/scenarios.ts, which is the
// canonical list: the web server only forwards values from there.

export const SCENARIO_HEADER = 'x-mock-scenario';

export const SCENARIOS = [
  'slow',
  'flaky-once',
  'unavailable',
  'server-error',
  'unauthorized',
  'rejected',
  'bad-response',
  'empty-response',
  'timeout',
] as const;

export type Scenario = (typeof SCENARIOS)[number];

export function isScenario(value: unknown): value is Scenario {
  return typeof value === 'string' && (SCENARIOS as readonly string[]).includes(value);
}

export type ScenarioTimings = { scenarioSlowMs: number; scenarioTimeoutMs: number };

// What the edge should do for a scenario request (whose api-key has already been checked).
// `body: undefined` means no body at all (the 204 case).
export type ScenarioDecision =
  | { kind: 'respond'; status: number; body?: unknown }
  | { kind: 'proxy'; delayMs: number };

const outage = { code: 'SERVICE_UNAVAILABLE', message: 'Simulated vendor outage, please retry' };

export function createScenarioResolver(
  timings: ScenarioTimings,
): (scenario: Exclude<Scenario, 'unauthorized'>, requestId: string | undefined) => ScenarioDecision {
  const flakySeen = new Set<string>();

  return (scenario, requestId) => {
    switch (scenario) {
      case 'slow':
        return { kind: 'proxy', delayMs: timings.scenarioSlowMs };
      case 'timeout':
        return { kind: 'proxy', delayMs: timings.scenarioTimeoutMs };
      case 'flaky-once':
        if (requestId === undefined || requestId === '') {
          return {
            kind: 'respond',
            status: 400,
            body: { code: 'INVALID_REQUEST', message: 'flaky-once needs an x-request-id header' },
          };
        }
        if (flakySeen.delete(requestId)) return { kind: 'proxy', delayMs: 0 };
        flakySeen.add(requestId);
        return { kind: 'respond', status: 503, body: outage };
      case 'unavailable':
        return { kind: 'respond', status: 503, body: outage };
      case 'server-error':
        return {
          kind: 'respond',
          status: 500,
          body: { code: 'INTERNAL_ERROR', message: 'Simulated vendor internal error' },
        };
      case 'rejected':
        return {
          kind: 'respond',
          status: 400,
          body: { code: 'INVALID_REQUEST', message: 'Simulated vendor validation failure' },
        };
      case 'bad-response':
        // Deliberately breaks the contract: not a UUID, and a string where a number belongs.
        return { kind: 'respond', status: 200, body: { quoteId: 'not-a-uuid', commissionRate: 'high' } };
      case 'empty-response':
        return { kind: 'respond', status: 204 };
    }
  };
}
