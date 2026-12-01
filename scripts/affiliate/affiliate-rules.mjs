// Portfolio affiliate-link specification (single source of truth for audit, CI copies and fixtures).
// Zero dependencies. Pure functions only. Never performs network requests.

export const APPROVED_TAG = 'xelarindo-20';
export const CANONICAL_HOST = 'www.amazon.com';
export const REQUIRED_DISCLOSURE = 'As an Amazon Associate I earn from qualifying purchases';

// The ten marketplaces treated as active.
export const ACTIVE_MARKETPLACES = Object.freeze([
  'amazon.com', 'amazon.ca', 'amazon.co.uk', 'amazon.de', 'amazon.fr',
  'amazon.it', 'amazon.es', 'amazon.nl', 'amazon.pl', 'amazon.se',
]);

const STORE_HOST = /^(?:www\.|smile\.)?amazon\.(?:com|ca|co\.uk|de|fr|it|es|nl|pl|se|co\.jp|com\.au|sg|ie|com\.be|in|com\.br|com\.mx|com\.tr|sa|ae|eg|cn)$/i;
const SHORT_HOST = /^(?:www\.)?(?:amzn\.to|a\.co|amzn\.eu|amzn\.asia|amzn\.com|amzn\.in)$/i;
const IMAGE_HOST = /(?:^|\.)(?:media-amazon\.com|images-amazon\.com|ssl-images-amazon\.com)$/i;

export const URL_PATTERN = /(?:https?:)?\/\/(?:[a-z0-9-]+\.)*(?:amazon\.(?:com\.au|com\.br|com\.mx|com\.tr|com\.be|co\.uk|co\.jp|com|ca|de|fr|it|es|nl|pl|se|sg|ie|in|sa|ae|eg|cn)|amzn\.(?:to|eu|asia|com|in)|a\.co|media-amazon\.com|images-amazon\.com|ssl-images-amazon\.com)(?![a-z0-9.-])(?:[^\s"'<>`\\)\]}]*)/gi;

const ASIN_PATH = /\/(?:dp|gp\/product|gp\/aw\/d|exec\/obidos\/ASIN)\/([^/?#]*)/i;

export function isValidAsinFormat(asin) {
  if (typeof asin !== 'string') return false;
  // Non-book ASINs start B0; book ASINs are the ISBN-10 (9 digits plus a digit or X).
  return /^B0[A-Z0-9]{8}$/.test(asin) || isValidIsbn10(asin);
}

export function isValidIsbn10(value) {
  if (!/^\d{9}[\dX]$/.test(value || '')) return false;
  let sum = 0;
  for (let i = 0; i < 10; i += 1) {
    const digit = value[i] === 'X' ? 10 : Number(value[i]);
    sum += digit * (10 - i);
  }
  return sum % 11 === 0;
}

export function buildProductUrl(asin) {
  if (!isValidAsinFormat(asin)) {
    throw new Error(`Invalid ASIN: ${JSON.stringify(asin)}`);
  }
  return `https://${CANONICAL_HOST}/dp/${asin}?tag=${APPROVED_TAG}`;
}

function decodeEntities(value) {
  return value.replace(/&amp;/gi, '&').replace(/&#38;/g, '&').replace(/&#x26;/gi, '&').replace(/\\u0026/gi, '&');
}

export function normaliseFoundUrl(raw) {
  let value = decodeEntities(String(raw)).replace(/[.,;:!]+$/, '');
  if (value.startsWith('//')) value = `https:${value}`;
  return value;
}

/** Classify one Amazon-related URL and list its structural violations. */
export function analyseUrl(raw) {
  const value = normaliseFoundUrl(raw);
  let url;
  try {
    url = new URL(value);
  } catch {
    return { url: value, kind: 'malformed', asin: null, tags: [], violations: ['MALFORMED_URL'] };
  }
  const host = url.hostname.toLowerCase();
  const tags = url.searchParams.getAll('tag');

  if (IMAGE_HOST.test(host)) {
    return { url: value, kind: 'amazon-image', asin: null, tags, violations: ['AMAZON_CDN_IMAGE'] };
  }
  if (SHORT_HOST.test(host)) {
    return { url: value, kind: 'shortlink', asin: null, tags, violations: ['SHORTLINK'] };
  }
  if (!STORE_HOST.test(host)) {
    // affiliate-program.amazon.com, aws.amazon.com, API endpoints and similar are not shopping links.
    return { url: value, kind: 'non-store', asin: null, tags, violations: [] };
  }

  const violations = [];
  const path = url.pathname;
  const asinMatch = path.match(ASIN_PATH);
  const asin = asinMatch ? asinMatch[1].toUpperCase() : null;
  let kind = 'other';
  if (asinMatch) kind = 'product';
  else if (/^\/s(?:\/|$)/.test(path)) kind = 'search';
  else if (/^\/(?:amazonprime|prime|kindle-dbs|hz\/audible|hz\/audiblemembership|tryprimefree|music\/unlimited|baby-reg|wedding|business|gp\/prime|gp\/video\/offers|dp\/B00NB86OYE)/i.test(path)) kind = 'program';
  else if (/^\/(?:b|gp\/browse|gp\/bestsellers|stores|shop|deals|gp\/goldbox)(?:\/|$)/i.test(path)) kind = 'category';
  else if (path === '/' || path === '') kind = 'home';

  const isShoppingLink = kind !== 'home' || tags.length > 0 || url.search.length > 0;
  if (!isShoppingLink) return { url: value, kind: 'bare-host', asin: null, tags, violations: [] };

  if (url.protocol !== 'https:') violations.push('NOT_HTTPS');
  if (host !== CANONICAL_HOST) {
    violations.push(/amazon\.com$/i.test(host) ? 'NON_CANONICAL_HOST' : 'REGIONAL_STOREFRONT');
  }
  if (tags.length === 0) violations.push('MISSING_TAG');
  if (tags.length > 1) violations.push('DUPLICATE_TAG');
  if (tags.some((tag) => tag !== APPROVED_TAG)) violations.push('WRONG_TAG');
  if (url.searchParams.has('creatorsDisableRedirect')) violations.push('REDIRECT_DISABLED_PARAM');
  if (/%25[0-9a-f]{2}/i.test(url.search + url.pathname)) violations.push('DOUBLE_ENCODED');
  if (kind === 'search') violations.push('SEARCH_LINK');

  if (kind === 'product') {
    if (!asin) violations.push('EMPTY_ASIN');
    else if (!isValidAsinFormat(asin)) violations.push('MALFORMED_ASIN');
    const extra = [...url.searchParams.keys()].filter((key) => key !== 'tag' && key !== 'creatorsDisableRedirect');
    if (extra.length) violations.push('EXTRA_PARAMS');
    if (!/^\/dp\/[^/]+\/?$/.test(path)) violations.push('NON_CANONICAL_PATH');
  }

  return { url: value, kind, asin, tags, violations };
}

/** Violations that must fail a build. Others are reported as warnings. */
export const BLOCKING = Object.freeze(new Set([
  'MALFORMED_URL', 'SHORTLINK', 'NOT_HTTPS', 'REGIONAL_STOREFRONT', 'MISSING_TAG', 'DUPLICATE_TAG',
  'WRONG_TAG', 'REDIRECT_DISABLED_PARAM', 'DOUBLE_ENCODED', 'EMPTY_ASIN', 'MALFORMED_ASIN', 'SEARCH_LINK',
]));

/** True for URL builders in source code ("/dp/${asin}", "/dp/[ASIN]", a bare "/dp/" prefix). */
export function isTemplateUrl(url) {
  return /\$\{|\{\{|\[|%s|\/dp\/\$?$|\/dp\/(?:ASIN|XXXXXXXXXX)\b|[?&=]\$$|\/s\?k=$/i.test(url);
}

export function extractAmazonUrls(text) {
  const found = String(text).match(URL_PATTERN) || [];
  return found.map(normaliseFoundUrl).filter((url) => !isTemplateUrl(url));
}
