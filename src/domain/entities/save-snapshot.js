import { createHash } from 'node:crypto';
import { ValidationError } from '../errors.js';
import { isPlainObject } from '../text.js';

export const MAX_SAVE_BYTES = 8 * 1024 * 1024;
export const MAX_FILES = 128;
export const EMPTY_SAVE = Buffer.from('{"version":1,"files":{}}', 'utf8');

const FILE_PATH_PATTERN = /^[A-Za-z0-9_.\-/]+$/;
// 标准 base64（带正确补位、无空白），等价于 Python base64.b64decode(value, validate=True)
const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

const utf8 = new TextDecoder('utf-8', { fatal: true });

/** 存档快照的版本标识：sha256(payload) 的强 ETag。 */
export function revisionOf(payload) {
  return `"${createHash('sha256').update(payload).digest('hex')}"`;
}

function isValidSavePath(key) {
  if (!key || key.length > 256 || !FILE_PATH_PATTERN.test(key)) return false;
  if (key.startsWith('/')) return false;
  return !key.split('/').includes('..');
}

/**
 * 校验存档快照：{version:1, files:{相对路径: base64}}，
 * 只允许 SAVE_DIR 下的普通相对路径，禁止绝对路径 / 路径穿越 / 非 base64。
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
