import { loadConfig } from './config.ts';
import { createEdge } from './edge.ts';

const config = loadConfig();

createEdge(config).listen(config.port, () => {
  console.log(`vendor-edge listening on :${config.port}`);
});

// Stateless mock: exit at once. Node as PID 1 ignores SIGTERM unless a handler is set.
process.on('SIGTERM', () => process.exit(0));
