import type { ParsedPinterestUrl } from '../models/types.js';

export class UrlValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UrlValidationError';
  }
}

const RESERVED_USERNAMES = new Set([
  'about',
  'ads',
  'business',
  'categories',
  'creators',
  'discover',
  'explore',
  'help',
  'homefeed',
  'ideas',
  'lens',
  'login',
  'logout',
  'messages',
  'news',
  'notifications',
  'pin',
  'resource',
  'search',
  'settings',
  'signup',
  'topics',
  'today',
  'visual-search',
]);

const USERNAME_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,49}$/;
// Accepts www.pinterest.com, fr.pinterest.com, uk.pinterest.com, and country sites like pinterest.de / pinterest.co.uk.
const IMAGE_HOST_RE = /^(?:[a-z0-9-]+\.)*pinterest\.[a-z]{2,3}(?:\.[a-z]{2})?$/;

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function isPinterestHost(hostname: string): boolean {
  return IMAGE_HOST_RE.test(hostname.toLowerCase());
}

function normalizeInputUrl(input: string): URL {
  const trimmed = input.trim();
  if (!trimmed) throw new UrlValidationError('Paste a Pinterest URL first.');
  if (trimmed.length > 2048) throw new UrlValidationError('The URL is too long.');

  let candidate = trimmed;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
    candidate = `https://${candidate.replace(/^\/+/, '')}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new UrlValidationError('That does not look like a valid URL.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new UrlValidationError('Only http and https URLs are supported.');
  }
  if (parsed.username || parsed.password) {
    throw new UrlValidationError('URLs with embedded credentials are not supported.');
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (host === 'pin.it' || host === 'www.pin.it') {
    throw new UrlValidationError(
      'Short pin.it links are not supported. Open the link, then paste the full pinterest.com/pin/... URL.',
    );
  }
  if (!isPinterestHost(host)) {
    throw new UrlValidationError('Only Pinterest URLs are supported (pinterest.com, country Pinterest sites, or pin.it).');
  }

  return parsed;
}

function extractPinId(segment: string | undefined): string | null {
  if (!segment) return null;
  const decoded = safeDecode(segment);
  if (/^\d+$/.test(decoded)) return decoded;
  const match = decoded.match(/--(\d+)$/);
  return match ? match[1] : null;
}

/**
 * Validate a Pinterest URL and classify it as pin, board, profile, or pin search.
 * This function is pure: it never contacts Pinterest or resolves short links.
 */
export function parsePinterestUrl(input: string): ParsedPinterestUrl {
  const url = normalizeInputUrl(input);
  const originalUrl = url.href;
  const segments = url.pathname.split('/').filter(Boolean).map(safeDecode);

  if (segments.length === 0) {
    throw new UrlValidationError('Paste a link to a pin, board, profile, or pin search.');
  }

  const first = segments[0].toLowerCase();

  if (first === 'pin') {
    const pinId = extractPinId(segments[1]) ?? (segments[2] && /^\d+$/.test(segments[2]) ? segments[2] : null);
    if (!pinId) {
      throw new UrlValidationError('That pin URL does not contain a numeric pin ID.');
    }
    return {
      kind: 'pin',
      originalUrl,
      canonicalUrl: `https://www.pinterest.com/pin/${pinId}/`,
      pinId,
      suggestedName: `pin-${pinId}`,
    };
  }

  if (first === 'search') {
    const scope = (segments[1] ?? 'pins').toLowerCase();
    const query = (url.searchParams.get('q') ?? '').trim();
    if (scope !== 'pins' && scope !== '') {
      throw new UrlValidationError('Only Pinterest pin search URLs are supported (example: /search/pins/?q=home+decor).');
    }
    if (!query) {
      throw new UrlValidationError('The search URL has no q= search term.');
    }
    return {
      kind: 'search',
      originalUrl,
      canonicalUrl: `https://www.pinterest.com/search/pins/?q=${encodeURIComponent(query)}`,
      query,
      suggestedName: `search-${query}`,
    };
  }

  if (first === 'ideas' || first === 'today' || first === 'explore' || first === 'discover') {
    throw new UrlValidationError(
      'Pinterest Ideas/Explore URLs are not supported. Use a pin search, board, profile, or pin URL.',
    );
  }

  if (RESERVED_USERNAMES.has(first)) {
    throw new UrlValidationError(
      'That Pinterest page is not a pin, board, profile, or pin search. Paste one of those URLs instead.',
    );
  }

  if (!USERNAME_RE.test(segments[0])) {
    throw new UrlValidationError('That Pinterest username or page name is not valid.');
  }

  if (segments.length === 1) {
    return {
      kind: 'profile',
      originalUrl,
      canonicalUrl: `https://www.pinterest.com/${segments[0]}/`,
      username: segments[0],
      suggestedName: segments[0],
    };
  }

  const boardSlug = segments[1];
  if (!USERNAME_RE.test(boardSlug)) {
    throw new UrlValidationError('That Pinterest board name is not valid.');
  }

  return {
    kind: 'board',
    originalUrl,
    canonicalUrl: `https://www.pinterest.com/${segments[0]}/${boardSlug}/`,
    username: segments[0],
    boardSlug,
    suggestedName: `${segments[0]}-${boardSlug}`,
  };
}
