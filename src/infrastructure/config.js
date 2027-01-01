import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERSION = '1.0';

// This file is <root>/src/infrastructure/config.js; two levels up is the project root (/app in the container)
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * Read configuration from environment variables:
 *   BALATRO_WEB_DIR           static site directory (default <project root>/public; /app/web in the container)
 *   BALATRO_DATA_DIR          data directory (default <project root>/data; /data in the container)
 *   BALATRO_LISTEN            listen address (default 0.0.0.0)
 *   BALATRO_PORT              listen port (default 3000; 0 means a random port)
 *   BALATRO_REG_MODE          account registration mode: open (default) | invite
 *   BALATRO_DELETE_GRACE_DAYS account deletion grace period in days (default 7, min 1, max 365)
 *   BALATRO_ADMIN_TOKEN       admin panel access token (optional; the admin API stays 404 when unset)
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
  const regMode = env.BALATRO_REG_MODE === 'invite' ? 'invite' : 'open';
  const rawGrace = env.BALATRO_DELETE_GRACE_DAYS === undefined || env.BALATRO_DELETE_GRACE_DAYS === ''
    ? 7
    : Number(env.BALATRO_DELETE_GRACE_DAYS);
  if (!Number.isFinite(rawGrace)) throw new Error(`invalid BALATRO_DELETE_GRACE_DAYS: ${env.BALATRO_DELETE_GRACE_DAYS}`);
  const deleteGraceDays = Math.max(1, Math.min(365, Math.floor(rawGrace)));
  const adminToken = typeof env.BALATRO_ADMIN_TOKEN === 'string' && env.BALATRO_ADMIN_TOKEN.trim() !== ''
    ? env.BALATRO_ADMIN_TOKEN.trim()
    : null;
  return Object.freeze({ version: VERSION, webDir, dataDir, host, port, regMode, deleteGraceDays, adminToken });
}
