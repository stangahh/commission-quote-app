import { loadConfig } from './config.ts';
import { createEdge } from './edge.ts';

const config = loadConfig();
const server = createEdge(config);

server.listen(config.port, () => {
  console.log(
    JSON.stringify({
      level: 'info',
      msg: 'vendor-edge listening',
      port: config.port,
      upstreamUrl: config.upstreamUrl,
      failureRate: config.failureRate,
      latencyMsMax: config.latencyMsMax,
      scenarioSlowMs: config.scenarioSlowMs,
      scenarioTimeoutMs: config.scenarioTimeoutMs,
    }),
  );
});

function shutdown(): void {
  server.close(() => process.exit(0));
  server.closeIdleConnections();
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
