import { httpsRequestParameters } from './graph.js';

export type RequestValue = { mode: 'fixed' | 'input'; value: string };
type QueryField = RequestValue & { key: string };
export type RequestFields = { origin: string; path: RequestValue[]; query: QueryField[] };
function decodePart(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
function decodeRequestValue(value: string): RequestValue {
  const parameter =
    /^(?:\{\{([A-Za-z][A-Za-z0-9_-]{0,63})\}\}|\{([A-Za-z][A-Za-z0-9_-]{0,63})\})$/.exec(value);
  return parameter
    ? { mode: 'input', value: (parameter[1] ?? parameter[2])! }
    : { mode: 'fixed', value: decodePart(value) };
}
export function urlFields(value: string): RequestFields {
  if (!value) return { origin: '', path: [{ mode: 'input', value: 'value' }], query: [] };
  const parts = /^(https:\/\/[^/?#]+)(\/[^?#]*)(?:\?([^#]*))?$/.exec(value);
  if (!parts) return { origin: '', path: [], query: [] };
  return {
    origin: parts[1]!,
    path: parts[2] === '/' ? [] : parts[2]!.slice(1).split('/').map(decodeRequestValue),
    query: parts[3]
      ? parts[3].split('&').map(part => {
          const separator = part.indexOf('=');
          return {
            key: decodePart(part.slice(0, separator)),
            ...decodeRequestValue(part.slice(separator + 1)),
          };
        })
      : [],
  };
}
function encodePart(value: string) {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    char => '%' + char.charCodeAt(0).toString(16).toUpperCase()
  );
}
export function requestUrl(fields: RequestFields) {
  if (!fields.origin.trim() && !fields.path.length && !fields.query.length) return '';
  const origin = fields.origin.trim();
  if (URL.parse(origin)?.origin !== origin || !origin.startsWith('https://')) return undefined;
  function segment(field: RequestValue) {
    if (field.mode === 'fixed') return encodePart(field.value);
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(field.value)) throw new Error('Invalid input name');
    return `{${field.value}}`;
  }
  try {
    if (fields.query.some(field => !field.key.trim())) return undefined;
    const path = '/' + fields.path.map(segment).join('/');
    const query = fields.query.length
      ? '?' + fields.query.map(field => `${encodePart(field.key)}=${segment(field)}`).join('&')
      : '';
    const url = origin + path + query;
    return httpsRequestParameters({ method: 'GET', retry: 'never', url }) !== undefined
      ? url
      : undefined;
  } catch {
    return undefined;
  }
}
