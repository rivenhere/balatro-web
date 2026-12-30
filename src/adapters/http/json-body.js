const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

/** 把请求体解析为 JSON 对象；非 UTF-8、非法 JSON、非对象（数组/null/标量）一律抛错。 */
export function parseJsonObject(buffer) {
  const data = JSON.parse(utf8Decoder.decode(buffer));
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('expected object');
  }
  return data;
}
