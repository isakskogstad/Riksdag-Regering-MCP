const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  aring: 'å', auml: 'ä', ouml: 'ö', Aring: 'Å', Auml: 'Ä', Ouml: 'Ö',
  eacute: 'é', Eacute: 'É', egrave: 'è', uuml: 'ü', Uuml: 'Ü', aacute: 'á', agrave: 'à',
  ndash: '–', mdash: '—', hellip: '…', rdquo: '”', ldquo: '“', rsquo: '’', lsquo: '‘',
  laquo: '«', raquo: '»', sect: '§', deg: '°', euro: '€', copy: '©', shy: '',
};

export function decodeEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[body] ?? match;
  });
}

/** Convert an HTML fragment to readable plain text with paragraph breaks preserved. */
export function htmlToText(html: string | null | undefined): string {
  if (!html) return '';
  const withBreaks = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|tr|table|blockquote|section|article)>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' ')
    .replace(/<[^>]+>/g, '');
  return decodeEntities(withBreaks)
    .replace(/\r/g, '')
    .replace(/[\u200b\u200c\u200d\ufeff\u00ad]/g, '')
    .replace(/[ \t ]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Single-line excerpt, cut at a word boundary. */
export function excerpt(input: string | null | undefined, maxChars = 280): string | undefined {
  const flat = htmlToText(input).replace(/\s+/g, ' ').trim();
  if (!flat) return undefined;
  if (flat.length <= maxChars) return flat;
  const cut = flat.slice(0, maxChars);
  const lastSpace = cut.lastIndexOf(' ');
  return `${cut.slice(0, lastSpace > maxChars * 0.6 ? lastSpace : maxChars)}…`;
}

export interface TextSlice {
  text: string;
  total_chars: number;
  offset: number;
  /** Offset to pass to continue reading. Absent when the end was reached. */
  next_offset?: number;
}

/** Return a window of a long text so large documents can be read in several calls. */
export function sliceText(text: string, offset: number, maxChars: number): TextSlice {
  const start = Math.min(Math.max(0, offset), text.length);
  let end = Math.min(text.length, start + maxChars);
  if (end < text.length) {
    // Prefer to stop at a paragraph or sentence boundary.
    const window = text.slice(start, end);
    const boundary = Math.max(window.lastIndexOf('\n'), window.lastIndexOf('. '));
    if (boundary > maxChars * 0.7) end = start + boundary + 1;
  }
  return {
    text: text.slice(start, end),
    total_chars: text.length,
    offset: start,
    ...(end < text.length ? { next_offset: end } : {}),
  };
}

/**
 * Recursively drop null, undefined, empty strings, empty arrays and empty objects to keep responses compact.
 * Empty arrays directly on the top-level object are kept, so an empty search result still shows its (empty) list.
 */
export function compact<T>(value: T, topLevel = true): T {
  if (Array.isArray(value)) {
    return value.map((item) => compact(item, false)).filter((item) => !isEmpty(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, raw] of Object.entries(value)) {
      const cleaned = compact(raw, false);
      if (!isEmpty(cleaned) || (topLevel && Array.isArray(cleaned))) out[key] = cleaned;
    }
    return out as T;
  }
  return value;
}

function isEmpty(value: unknown): boolean {
  if (value === null || value === undefined || value === '') return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.keys(value as object).length === 0;
  return false;
}

/** Riksdagen returns a bare object instead of an array when there is exactly one item. */
export function asArray<T>(value: T | T[] | null | undefined): T[] {
  if (value === null || value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

export function toInt(value: unknown, fallback = 0): number {
  const parsed = parseInt(String(value ?? ''), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}
