/* ==========================================================================
   NRK Nedlaster – små hjelpere uten tilstand
   Rene hjelpefunksjoner for tekst, tall, URL-er og bevegelse.
   Tilpasset mønstre fra HolyArrs (https://github.com/HolyArrs/HolyArrs), AGPL-3.0.
   ========================================================================== */

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function str(value) {
  if (typeof value === 'string') return value;
  if (value == null) return '';
  return String(value);
}

export function toFiniteNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function plural(count, one, many) {
  return count === 1 ? one : many;
}

export function safeHttpUrl(value) {
  const text = str(value).trim();
  return /^https?:\/\//i.test(text) ? text : null;
}

// Gjør bare nrk.no-adresser (uten protokoll) om til https:// før de brukes eller vises.
export function normalizeInputUrl(value) {
  const text = str(value).trim();
  if (!text) return '';
  if (/^https?:\/\//i.test(text)) return text;
  if (/^(?:www\.)?(?:tv\.)?nrk\.no(?:\/|$)/i.test(text)) return `https://${text}`;
  return text;
}

export function isUrlLike(value) {
  const text = str(value).trim();
  return /^https?:\/\//i.test(text) || /nrk\.no/i.test(text);
}

export function inferKind(url) {
  const lower = str(url).toLowerCase();
  if (/episode(?:[-/]|$)/.test(lower)) return 'episode';
  if (/\/serie(?:[/-]|$)/.test(lower)) return 'series';
  return 'movie';
}

export function basename(filePath) {
  const parts = str(filePath).split(/[\\/]+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : str(filePath);
}

export function foldText(value) {
  return str(value)
    .toLowerCase()
    .replace(/æ/g, 'ae')
    .replace(/ø/g, 'o')
    .replace(/å/g, 'a')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function prefersReducedMotion() {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
