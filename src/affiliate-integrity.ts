import {
  DEFAULT_AFFILIATE_TAG,
  bountyLinkAttributes,
  buildAmazonProductUrl,
  isValidAsin,
  validateAmazonBountyUrl,
  validateAmazonProductUrl,
} from "./affiliate.ts";
import { type AmazonCreatorsEnv, type CatalogHealthSummary, getCatalogHealth } from "./amazon-creators.ts";
import { DAILY_ORACLE_EDIT_POOL } from "./daily-oracle-edit.ts";
import { BOUNTY_OFFERS, SHOP_PRODUCTS, productBySlug } from "./shop-data.ts";

export const INTEGRITY_REPORT_KV_KEY = "affiliate:integrity:latest";

export interface AffiliateIntegrityIssue {
  scope: "product" | "bounty" | "rotation";
  id: string;
  reason: string;
}

export interface AffiliateIntegrityReport {
  checkedAt: string;
  status: "pass" | "fail";
  totalProducts: number;
  uniqueAsins: number;
  uniqueSlugs: number;
  validProductUrls: number;
  validBounties: number;
  rotationPoolSize: number;
  consecutiveDeptRepeats: number;
  issueCount: number;
  issues: AffiliateIntegrityIssue[];
  creatorsHealth: CatalogHealthSummary;
}

const PROHIBITED_CLAIM_PATTERN =
  /\b(cures?|scientifically proven healing|guaranteed outcome|supernatural protection|ward off evil|medical treatment)\b/i;

export async function runAffiliateIntegrityCheck(
  env: AmazonCreatorsEnv = {},
): Promise<AffiliateIntegrityReport> {
  const issues: AffiliateIntegrityIssue[] = [];
  const slugs = new Set<string>();
  const asins = new Set<string>();
  let validProductUrls = 0;

  for (const product of SHOP_PRODUCTS) {
    if (slugs.has(product.slug)) {
      issues.push({ scope: "product", id: product.slug, reason: "duplicate_slug" });
    }
    slugs.add(product.slug);

    // An empty identifier marks a quarantined edition: editorial card only, no link.
    if (product.asin === "") continue;

    if (!isValidAsin(product.asin)) {
      issues.push({ scope: "product", id: product.slug, reason: `invalid_asin:${product.asin}` });
    } else if (asins.has(product.asin)) {
      issues.push({ scope: "product", id: product.slug, reason: `duplicate_asin:${product.asin}` });
    }
    asins.add(product.asin);

    try {
      const url = buildAmazonProductUrl(product.asin);
      const check = validateAmazonProductUrl(url, DEFAULT_AFFILIATE_TAG);
      if (check.valid) {
        validProductUrls += 1;
      } else {
        issues.push({ scope: "product", id: product.slug, reason: check.reason || "invalid_url" });
      }
    } catch (error) {
      issues.push({
        scope: "product",
        id: product.slug,
        reason: error instanceof Error ? error.message : "url_build_error",
      });
    }

    const copy = `${product.title} ${product.summary} ${product.whyItFits}`;
    if (PROHIBITED_CLAIM_PATTERN.test(copy)) {
      issues.push({ scope: "product", id: product.slug, reason: "prohibited_healing_or_supernatural_claim" });
    }
  }

  let validBounties = 0;
  for (const offer of BOUNTY_OFFERS) {
    const attrs = bountyLinkAttributes(offer.amazonPath);
    const check = validateAmazonBountyUrl(attrs.href, DEFAULT_AFFILIATE_TAG);
    if (check.valid) {
      validBounties += 1;
    } else {
      issues.push({ scope: "bounty", id: offer.slug, reason: check.reason || "invalid_bounty_url" });
    }
  }

  let consecutiveDeptRepeats = 0;
  let prevDept: string | null = null;
  for (const slot of DAILY_ORACLE_EDIT_POOL) {
    const prod = productBySlug(slot.slug);
    if (!prod) {
      issues.push({ scope: "rotation", id: slot.slug, reason: "missing_rotation_product" });
      continue;
    }
    if (prevDept && prod.department === prevDept) {
      consecutiveDeptRepeats += 1;
      issues.push({ scope: "rotation", id: slot.slug, reason: `consecutive_department_repeat:${prod.department}` });
    }
    prevDept = prod.department;
  }

  const creatorsHealth = await getCatalogHealth(
    env,
    SHOP_PRODUCTS.map((p) => p.asin),
  );

  const report: AffiliateIntegrityReport = {
    checkedAt: new Date().toISOString(),
    status: issues.length === 0 ? "pass" : "fail",
    totalProducts: SHOP_PRODUCTS.length,
    uniqueAsins: asins.size,
    uniqueSlugs: slugs.size,
    validProductUrls,
    validBounties,
    rotationPoolSize: DAILY_ORACLE_EDIT_POOL.length,
    consecutiveDeptRepeats,
    issueCount: issues.length,
    issues,
    creatorsHealth,
  };

  if (env.ORACLE_KV) {
    try {
      await env.ORACLE_KV.put(INTEGRITY_REPORT_KV_KEY, JSON.stringify(report), {
        expirationTtl: 60 * 60 * 24 * 14,
      });
    } catch {
      // Non-fatal KV write error
    }
  }

  return report;
}

export async function readLatestIntegrityReport(
  env: AmazonCreatorsEnv = {},
): Promise<AffiliateIntegrityReport> {
  if (env.ORACLE_KV) {
    try {
      const cached = await env.ORACLE_KV.get<AffiliateIntegrityReport>(INTEGRITY_REPORT_KV_KEY, "json");
      if (cached && cached.checkedAt) return cached;
    } catch {
      // Fall through to live check
    }
  }
  return runAffiliateIntegrityCheck(env);
}
