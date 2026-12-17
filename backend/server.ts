import 'dotenv/config';
import { createApp } from './app.js';

let instance: ReturnType<typeof createApp>;
let shuttingDown = false;
async function shutdownNow(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\nReceived ${signal}. Stopping PinFetch...`);
  server.close();
  await instance.close().catch((error) => console.error('Shutdown warning:', error));
  process.exit(0);
}

instance = createApp({
  onShutdownRequest: () => {
    void shutdownNow('web shutdown button');
  },
});
const { app, config } = instance;

const server = app.listen(config.port, config.host, () => {
  console.log('');
  console.log('  PinFetch is running');
  console.log(`  Local URL : http://${config.host}:${config.port}`);
  console.log(`  Data file : ${config.dataDir}`);
  console.log('  Collector : Browser extension (no API key needed)');
  console.log('  Press Ctrl+C to stop.');
  console.log('');
});

server.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`Port ${config.port} is already in use. Close the other PinFetch process or set PORT in .env.`);
  } else {
    console.error('PinFetch could not start:', error.message);
  }
  process.exit(1);
});

process.on('SIGINT', () => {
  void shutdownNow('SIGINT');
});
process.on('SIGTERM', () => {
  void shutdownNow('SIGTERM');
});
