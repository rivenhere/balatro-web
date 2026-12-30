import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERSION = '0.2';

// 本文件位于 <root>/src/infrastructure/config.js，向上两级即项目根（容器内为 /app）
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * 从环境变量读取配置：
 *   BALATRO_WEB_DIR   静态站点目录（默认 <项目根>/public；容器里为 /app/web）
 *   BALATRO_DATA_DIR  数据目录（默认 <项目根>/data；容器里为 /data）
 *   BALATRO_LISTEN    监听地址（默认 0.0.0.0）
 *   BALATRO_PORT      监听端口（默认 3000，0 表示随机端口）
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
