const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

/** Parse the request body into a JSON object; throw on non-UTF-8, invalid JSON, or non-objects (arrays/null/scalars). */
export function parseJsonObject(buffer) {
  const data = JSON.parse(utf8Decoder.decode(buffer));
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('expected object');
  }
  return data;
}
