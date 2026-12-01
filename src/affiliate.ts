export const DEFAULT_AFFILIATE_TAG = "xelarindo-20";
export const AMAZON_ASSOCIATES_DISCLOSURE =
  "As an Amazon Associate I earn from qualifying purchases.";
export const AFFILIATE_LINK_REL = "sponsored nofollow noopener";

// amazon.com is the only shopper destination. The origin and tag are fixed: no
// environment value, argument or catalogue field can replace them.
const AMAZON_ORIGIN = "https://www.amazon.com";
const APPROVED_AMAZON_HOSTS = new Set(["www.amazon.com"]);
const SEARCH_PARAM_KEYS = new Set(["k", "field-keywords", "url", "rh", "keywords", "ref_"]);
const APPROVED_BOUNTY_PATHS = new Set([
  "/hz/audible/mlp/membership/standard",
  "/hz/audible/mlp/membership/premiumplus",
  "/kindle-dbs/hz/signup",
  "/kindle-dbs/hz/subscribe/ku",
  "/amazonprime",
]);

/** Non-book ASINs start with B0; numeric book ASINs must pass the ISBN-10 checksum. */
export function isValidAsin(asin: string): boolean {
  const value = asin.trim().toUpperCase();
  if (/^B0[A-Z0-9]{8}$/.test(value)) return true;
  if (!/^\d{9}[\dX]$/.test(value)) return false;
  const sum = [...value].reduce(
    (total, char, index) => total + (char === "X" ? 10 : Number(char)) * (10 - index),
    0,
  );
  return sum % 11 === 0;
}

export function validateAmazonProductUrl(
  rawUrl: string,
  expectedTag = DEFAULT_AFFILIATE_TAG,
): { valid: boolean; reason?: string; asin?: string; tag?: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, reason: "invalid_url" };
  }
  if (parsed.protocol !== "https:") return { valid: false, reason: "non_https" };
  if (!APPROVED_AMAZON_HOSTS.has(parsed.hostname.toLowerCase())) {
    return { valid: false, reason: "unsupported_marketplace" };
  }
  if (parsed.pathname === "/s" || parsed.pathname.startsWith("/gp/search")) {
    return { valid: false, reason: "search_page_url" };
  }
  for (const key of parsed.searchParams.keys()) {
    if (SEARCH_PARAM_KEYS.has(key.toLowerCase())) {
      return { valid: false, reason: `forbidden_search_param:${key}` };
    }
  }
  const dpMatch = parsed.pathname.match(/^\/dp\/([A-Z0-9]{10})$/);
  if (!dpMatch) return { valid: false, reason: "invalid_dp_path" };
  const tags = parsed.searchParams.getAll("tag");
  if (tags.length !== 1) return { valid: false, reason: "invalid_tag_count" };
  if (tags[0] !== expectedTag) return { valid: false, reason: `wrong_tag:${tags[0]}` };
  if (Array.from(parsed.searchParams.keys()).some((k) => k !== "tag")) {
    return { valid: false, reason: "unexpected_query_params" };
  }
  return { valid: true, asin: dpMatch[1], tag: tags[0] };
}

export function validateAmazonBountyUrl(
  rawUrl: string,
  expectedTag = DEFAULT_AFFILIATE_TAG,
): { valid: boolean; reason?: string; path?: string; tag?: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, reason: "invalid_url" };
  }
  if (parsed.protocol !== "https:") return { valid: false, reason: "non_https" };
  if (!APPROVED_AMAZON_HOSTS.has(parsed.hostname.toLowerCase())) {
    return { valid: false, reason: "unsupported_marketplace" };
  }
  if (!APPROVED_BOUNTY_PATHS.has(parsed.pathname)) {
    return { valid: false, reason: `unapproved_bounty_path:${parsed.pathname}` };
  }
  const tags = parsed.searchParams.getAll("tag");
  if (tags.length !== 1 || tags[0] !== expectedTag) {
    return { valid: false, reason: "invalid_bounty_tag" };
  }
  return { valid: true, path: parsed.pathname, tag: tags[0] };
}

export function buildAmazonProductUrl(asin: string): string {
  const targetAsin = asin.trim().toUpperCase();
  if (!isValidAsin(targetAsin)) {
    throw new Error(`Invalid Amazon ASIN: "${targetAsin}"`);
  }
  return `${AMAZON_ORIGIN}/dp/${targetAsin}?tag=${DEFAULT_AFFILIATE_TAG}`;
}

export function affiliateLinkAttributes(asin: string): {
  href: string;
  target: "_blank";
  rel: typeof AFFILIATE_LINK_REL;
} {
  return { href: buildAmazonProductUrl(asin), target: "_blank", rel: AFFILIATE_LINK_REL };
}

export function buildAmazonBountyUrl(path: string): string {
  if (!APPROVED_BOUNTY_PATHS.has(path)) {
    throw new Error(`Unapproved Amazon programme path: "${path}"`);
  }
  return `${AMAZON_ORIGIN}${path}?tag=${DEFAULT_AFFILIATE_TAG}`;
}

export function bountyLinkAttributes(path: string): {
  href: string;
  target: "_blank";
  rel: typeof AFFILIATE_LINK_REL;
} {
  return { href: buildAmazonBountyUrl(path), target: "_blank", rel: AFFILIATE_LINK_REL };
}
