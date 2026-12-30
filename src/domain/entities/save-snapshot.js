import { createHash } from 'node:crypto';
import { ValidationError } from '../errors.js';
import { isPlainObject } from '../text.js';

export const MAX_SAVE_BYTES = 8 * 1024 * 1024;
export const MAX_FILES = 128;
// 槽位：0 = 共享文件（settings.jkr / metrics.jkr 等根目录文件），1..3 = 三个游戏档案目录
export const SAVE_SLOTS = [0, 1, 2, 3];
export const EMPTY_SAVE = Buffer.from('{"version":1,"files":{}}', 'utf8');

const FILE_PATH_PATTERN = /^[A-Za-z0-9_.\-/]+$/;
// 标准 base64（带正确补位、无空白），等价于 Python base64.b64decode(value, validate=True)
const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

const utf8 = new TextDecoder('utf-8', { fatal: true });

/** 存档快照的版本标识：sha256(payload) 的强 ETag。 */
export function revisionOf(payload) {
  return `"${createHash('sha256').update(payload).digest('hex')}"`;
}

/** 解析槽位参数（URL 字符串或数字），合法返回 0..3，否则返回 null。 */
export function parseSlot(value) {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= 0 && value <= 3 ? value : null;
  }
  if (typeof value === 'string' && /^[0-3]$/.test(value)) return Number(value);
  return null;
}

/**
 * 把 SAVE_DIR 相对路径归入槽位：
 *   "1/profile.jkr" → { slot: 1, key: "profile.jkr" }
 *   "settings.jkr"  → { slot: 0, key: "settings.jkr" }
 */
export function bucketOfPath(key) {
  const match = /^([123])\/(.+)$/.exec(key);
  return match ? { slot: Number(match[1]), key: match[2] } : { slot: 0, key };
}

/** 把扁平文件表按槽位分组（用于旧版整份快照迁移）。 */
export function partitionFiles(files) {
  const buckets = { 0: {}, 1: {}, 2: {}, 3: {} };
  for (const [key, value] of Object.entries(files)) {
    const { slot, key: relative } = bucketOfPath(key);
    buckets[slot][relative] = value;
  }
  return buckets;
}

/** 规范化快照字节：files 键排序后序列化，与前端 canonical() 一致（ETag 语义）。 */
export function canonicalSave(files) {
  const sorted = {};
  for (const key of Object.keys(files).sort()) sorted[key] = files[key];
  return Buffer.from(JSON.stringify({ version: 1, files: sorted }), 'utf8');
}

/** 解析已存储的快照，返回 files 映射（存储内容已通过校验）。 */
export function parseSaveFiles(payload) {
  const parsed = JSON.parse(utf8.decode(payload));
  return parsed.files;
}

function isValidSavePath(key) {
  if (!key || key.length > 256 || !FILE_PATH_PATTERN.test(key)) return false;
  if (key.startsWith('/')) return false;
  const parts = key.split('/');
  if (parts.includes('..')) return false;
  // 槽位快照内的路径相对槽位目录，不允许再出现 1/ 2/ 3/ 前缀（避免 hydrate 时套娃）
  if (parts.length > 1 && (parts[0] === '1' || parts[0] === '2' || parts[0] === '3')) return false;
  return true;
}

/**
 * 校验单个槽位的存档快照：{version:1, files:{相对路径: base64}}，
 * 只允许槽位目录下的普通相对路径，禁止绝对路径 / 路径穿越 / 非 base64。
 */
export function validateSavePayload(payload) {
  if (payload.length > MAX_SAVE_BYTES) throw new ValidationError('save too large');

  let parsed;
  try {
    parsed = JSON.parse(utf8.decode(payload));
  } catch {
    throw new ValidationError('invalid json');
  }
  if (!isPlainObject(parsed) || parsed.version !== 1) {
    throw new ValidationError('unsupported save format');
  }

  const { files } = parsed;
  if (!isPlainObject(files) || Object.keys(files).length > MAX_FILES) {
    throw new ValidationError('invalid files map');
  }

  for (const [key, value] of Object.entries(files)) {
    if (
      typeof value !== 'string'
      || !isValidSavePath(key)
      || value.length > MAX_SAVE_BYTES
      || !BASE64_PATTERN.test(value)
    ) {
      throw new ValidationError('invalid save entry');
    }
  }
}
