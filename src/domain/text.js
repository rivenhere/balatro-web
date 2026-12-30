/**
 * 领域层值清洗工具：纯函数，不依赖任何运行时或框架。
 * 语义与 v0.2 Python 版保持一致（去控制字符、trim、按码点截断）。
 */
export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 过滤 ASCII 控制字符（< 0x20 与 0x7f），trim 后按 Unicode 码点截断。 */
export function cleanText(value, limit) {
  if (typeof value !== 'string') return '';
  let filtered = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) filtered += value[i];
  }
  return Array.from(filtered.trim()).slice(0, limit).join('');
}

/** 整数清洗：非数字（含布尔）返回 0，小数向零取整，非有限值返回 0。 */
export function toInteger(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.trunc(value);
}

/** 分数清洗：必须是非负有限数字，否则返回 null。 */
export function parseScore(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return value;
}
