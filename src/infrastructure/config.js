import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERSION = '0.2';

// This file is <root>/src/infrastructure/config.js; two levels up is the project root (/app in the container)
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * Read configuration from environment variables:
 *   BALATRO_WEB_DIR   static site directory (default <project root>/public; /app/web in the container)
 *   BALATRO_DATA_DIR  data directory (default <project root>/data; /data in the container)
 *   BALATRO_LISTEN    listen address (default 0.0.0.0)
 *   BALATRO_PORT      listen port (default 3000; 0 means a random port)
 */
export function loadConfig(env = process.env) {
  const webDir = path.resolve(env.BALATRO_WEB_DIR || path.join(PROJECT_ROOT, 'public'));
  const dataDir = path.resolve(env.BALATRO_DATA_DIR || path.join(PROJECT_ROOT, 'data'));
  const host = env.BALATRO_LISTEN || '0.0.0.0';
  const rawPort = env.BALATRO_PORT === undefined || env.BALATRO_PORT === '' ? '3000' : env.BALATRO_PORT;
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`invalid BALATRO_PORT: ${rawPort}`);
  }
  return Object.freeze({ version: VERSION, webDir, dataDir, host, port });
}
