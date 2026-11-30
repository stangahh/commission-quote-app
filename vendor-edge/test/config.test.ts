import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.ts';

describe('loadConfig', () => {
  it('applies defaults when only the key is set', () => {
    assert.deepEqual(loadConfig({ VENDOR_API_KEY: 'k' }), {
      apiKey: 'k',
      upstreamUrl: 'http://localhost:9000',
      failureRate: 0.2,
      latencyMsMax: 0,
      scenarioSlowMs: 1500,
      scenarioTimeoutMs: 10000,
      port: 8081,
    });
  });

  it('reads overrides', () => {
    const config = loadConfig({
      VENDOR_API_KEY: 'k',
      UPSTREAM_URL: 'http://specmatic:9000',
      FAILURE_RATE: '0',
      LATENCY_MS_MAX: '250',
      SCENARIO_SLOW_MS: '20',
      SCENARIO_TIMEOUT_MS: '0',
      PORT: '9999',
    });
    assert.equal(config.scenarioSlowMs, 20);
    assert.equal(config.scenarioTimeoutMs, 0);
    assert.equal(config.upstreamUrl, 'http://specmatic:9000');
    assert.equal(config.failureRate, 0);
    assert.equal(config.latencyMsMax, 250);
    assert.equal(config.port, 9999);
  });

  it('requires VENDOR_API_KEY', () => {
    assert.throws(() => loadConfig({}), /VENDOR_API_KEY is required/);
    assert.throws(() => loadConfig({ VENDOR_API_KEY: '' }), /VENDOR_API_KEY is required/);
  });

  it('rejects an out-of-range or non-numeric FAILURE_RATE', () => {
    assert.throws(() => loadConfig({ VENDOR_API_KEY: 'k', FAILURE_RATE: '1.5' }), /FAILURE_RATE/);
    assert.throws(() => loadConfig({ VENDOR_API_KEY: 'k', FAILURE_RATE: '-0.1' }), /FAILURE_RATE/);
    assert.throws(() => loadConfig({ VENDOR_API_KEY: 'k', FAILURE_RATE: 'abc' }), /FAILURE_RATE/);
  });

  it('rejects a non-integer or negative LATENCY_MS_MAX', () => {
    assert.throws(() => loadConfig({ VENDOR_API_KEY: 'k', LATENCY_MS_MAX: '1.5' }), /LATENCY_MS_MAX/);
    assert.throws(() => loadConfig({ VENDOR_API_KEY: 'k', LATENCY_MS_MAX: '-1' }), /LATENCY_MS_MAX/);
  });

  it('rejects a non-integer, negative or non-numeric SCENARIO_SLOW_MS or SCENARIO_TIMEOUT_MS', () => {
    for (const name of ['SCENARIO_SLOW_MS', 'SCENARIO_TIMEOUT_MS']) {
      for (const raw of ['1.5', '-1', 'abc']) {
        assert.throws(() => loadConfig({ VENDOR_API_KEY: 'k', [name]: raw }), new RegExp(name), `${name}=${raw}`);
      }
    }
  });

  it('rejects an invalid UPSTREAM_URL or PORT', () => {
    assert.throws(() => loadConfig({ VENDOR_API_KEY: 'k', UPSTREAM_URL: 'not a url' }), /UPSTREAM_URL/);
    assert.throws(() => loadConfig({ VENDOR_API_KEY: 'k', UPSTREAM_URL: 'https://x' }), /UPSTREAM_URL/);
    assert.throws(() => loadConfig({ VENDOR_API_KEY: 'k', PORT: '70000' }), /PORT/);
    assert.throws(() => loadConfig({ VENDOR_API_KEY: 'k', PORT: '80.5' }), /PORT/);
  });
});
