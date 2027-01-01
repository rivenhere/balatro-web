import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERSION = '1.0';

// This file is <root>/src/infrastructure/config.js; two levels up is the project root (/app in the container)
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * Runtime startup options come from CLI flags, never environment variables — all application
 * settings live in the SQLite `settings` table and are managed from the admin panel.
 *
 *   --data-dir <path>   data directory (default <project root>/data; /data in the container)
 *   --web-dir <path>    static site directory (default <project root>/public)
 *   --host <addr>       listen address (default 0.0.0.0)
 *   --port <number>     listen port (default 3000; 0 picks a random port)
 *   --no-online-board   do not forward anything to the public online leaderboard (default: enabled)
 */
export function parseArgs(argv = []) {
  const options = {};
  const flags = {
    '--data-dir': 'dataDir',
    '--web-dir': 'webDir',
    '--host': 'host',
    '--port': 'port',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--no-online-board') {
      options.onlineBoard = false;
      continue;
    }
    const eq = token.indexOf('=');
    const flag = eq === -1 ? token : token.slice(0, eq);
    const name = flags[flag];
    if (!name) throw new Error(`unknown option: ${token}`);
    const value = eq === -1 ? argv[++i] : token.slice(eq + 1);
    if (value === undefined || value === '' || value.startsWith('--')) {
      throw new Error(`missing value for ${flag}`);
    }
    options[name] = value;
  }
  return options;
}

export function loadConfig(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  const webDir = path.resolve(options.webDir || path.join(PROJECT_ROOT, 'public'));
  const dataDir = path.resolve(options.dataDir || path.join(PROJECT_ROOT, 'data'));
  const host = options.host || '0.0.0.0';
  const rawPort = options.port === undefined ? '3000' : options.port;
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`invalid --port: ${rawPort}`);
  }
  return Object.freeze({
    version: VERSION,
    webDir,
    dataDir,
    host,
    port,
    onlineBoardEnabled: options.onlineBoard !== false,
  });
}
