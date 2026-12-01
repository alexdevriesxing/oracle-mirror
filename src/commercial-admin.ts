import { DEFAULT_AFFILIATE_TAG, buildAmazonProductUrl } from "./affiliate.ts";
import {
  type AffiliateIntegrityReport,
  readLatestIntegrityReport,
  runAffiliateIntegrityCheck,
} from "./affiliate-integrity.ts";
import { type AmazonCreatorsEnv } from "./amazon-creators.ts";
import {
  DEFAULT_DAILY_ORACLE_TIMEZONE,
  buildDailyOracleSchedule,
  clearDailyOracleOverride,
  readDailyOracleOverrides,
  saveDailyOracleOverride,
} from "./daily-oracle-edit.ts";
import { SHOP_DEPARTMENTS, SHOP_PRODUCTS, productBySlug } from "./shop-data.ts";

export interface CommercialAdminEnv extends AmazonCreatorsEnv {
  ORACLE_ADMIN_TOKEN?: string;
  ADMIN_TOKEN?: string;
  DAILY_ORACLE_TIMEZONE?: string;
}

export interface DailyAggregateCounters {
  dateKey: string;
  shopViews: number;
  productViews: number;
  outboundClicks: number;
  dailyEditImpressions: number;
  dailyEditClicks: number;
  byDepartment: Record<string, number>;
  byProduct: Record<string, number>;
}

const COMMERCIAL_AGG_PREFIX = "commercial:agg:v1:";
const AGG_TTL_SECONDS = 60 * 60 * 24 * 90;

const COMMERCIAL_EVENTS = new Set([
  "shop_view",
  "shop_product_view",
  "affiliate_outbound_click",
  "daily_oracle_edit_impression",
  "daily_oracle_edit_click",
]);

function aggKey(dateKey: string): string {
  return `${COMMERCIAL_AGG_PREFIX}${dateKey}`;
}

function todayUtcKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

function emptyDayCounters(dateKey: string): DailyAggregateCounters {
  return {
    dateKey,
    shopViews: 0,
    productViews: 0,
    outboundClicks: 0,
    dailyEditImpressions: 0,
    dailyEditClicks: 0,
    byDepartment: {},
    byProduct: {},
  };
}

export async function recordAggregateCommercialEvent(
  env: Pick<AmazonCreatorsEnv, "ORACLE_KV">,
  eventName: string,
  strings: Record<string, string>,
  now = new Date(),
): Promise<boolean> {
  if (!COMMERCIAL_EVENTS.has(eventName) || !env.ORACLE_KV) return false;
  const dateKey = todayUtcKey(now);
  const key = aggKey(dateKey);

  try {
    const existing =
      (await env.ORACLE_KV.get<DailyAggregateCounters>(key, "json")) ||
      emptyDayCounters(dateKey);

    if (eventName === "shop_view") existing.shopViews += 1;
    if (eventName === "shop_product_view") existing.productViews += 1;
    if (eventName === "affiliate_outbound_click") {
      existing.outboundClicks += 1;
      const dept = strings.shop_department?.slice(0, 64);
      const slug = strings.shop_product?.slice(0, 96);
      if (dept) existing.byDepartment[dept] = (existing.byDepartment[dept] || 0) + 1;
      if (slug) existing.byProduct[slug] = (existing.byProduct[slug] || 0) + 1;
    }
    if (eventName === "daily_oracle_edit_impression") existing.dailyEditImpressions += 1;
    if (eventName === "daily_oracle_edit_click") existing.dailyEditClicks += 1;

    await env.ORACLE_KV.put(key, JSON.stringify(existing), { expirationTtl: AGG_TTL_SECONDS });
    return true;
  } catch {
    return false;
  }
}

export async function readAggregateCommercialReport(
  env: Pick<AmazonCreatorsEnv, "ORACLE_KV">,
  days = 14,
  now = new Date(),
): Promise<DailyAggregateCounters[]> {
  const results: DailyAggregateCounters[] = [];
  for (let i = 0; i < days; i++) {
    const date = new Date(now.getTime() - i * 86_400_000);
    const dateKey = todayUtcKey(date);
    if (!env.ORACLE_KV) {
      results.push(emptyDayCounters(dateKey));
      continue;
    }
    try {
      const stored = await env.ORACLE_KV.get<DailyAggregateCounters>(aggKey(dateKey), "json");
      results.push(stored || emptyDayCounters(dateKey));
    } catch {
      results.push(emptyDayCounters(dateKey));
    }
  }
  return results;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

export function isAuthorizedAdmin(request: Request, env: CommercialAdminEnv): boolean {
  const expected = (env.ORACLE_ADMIN_TOKEN || env.ADMIN_TOKEN || "").trim();
  if (!expected) return false;
  const authHeader = request.headers.get("Authorization") || "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const headerToken = (request.headers.get("X-Oracle-Admin-Token") || "").trim();
  const candidate = bearer || headerToken;
  return constantTimeEqual(candidate, expected);
}

function csvCell(value: unknown): string {
  const str = String(value ?? "");
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function toCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [headers.map(csvCell).join(",")];
  for (const row of rows) {
    lines.push(row.map(csvCell).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}

export function buildCatalogCsv(): string {
  return toCsv(
    ["slug", "asin", "title", "creator", "department", "format", "experience_level", "amazon_url", "affiliate_tag"],
    SHOP_PRODUCTS.map((p) => [
      p.slug,
      p.asin,
      p.title,
      p.creator,
      p.department,
      p.format,
      p.experienceLevel,
      p.asin ? buildAmazonProductUrl(p.asin) : "",
      p.asin ? DEFAULT_AFFILIATE_TAG : "",
    ]),
  );
}

export function buildRotationCsv(timezone = DEFAULT_DAILY_ORACLE_TIMEZONE): string {
  const schedule = buildDailyOracleSchedule(30, { timezone });
  return toCsv(
    ["date_key", "timezone", "day_slot", "mode", "is_override", "slug", "asin", "title", "department", "amazon_url"],
    schedule.map((item) => [
      item.dateKey,
      item.timezone,
      item.dayNumber,
      item.mode,
      item.isOverride,
      item.product?.slug || "editorial-fallback",
      item.product?.asin || "",
      item.product?.title || item.fallbackFeature?.title || "",
      item.product?.department || "editorial",
      item.amazonUrl || "",
    ]),
  );
}

export function buildAnalyticsCsv(report: DailyAggregateCounters[]): string {
  return toCsv(
    ["date_utc", "shop_views", "product_views", "outbound_clicks", "daily_edit_impressions", "daily_edit_clicks", "daily_edit_ctr_pct"],
    report.map((day) => {
      const ctr =
        day.dailyEditImpressions > 0
          ? ((day.dailyEditClicks / day.dailyEditImpressions) * 100).toFixed(2)
          : "0.00";
      return [
        day.dateKey,
        day.shopViews,
        day.productViews,
        day.outboundClicks,
        day.dailyEditImpressions,
        day.dailyEditClicks,
        ctr,
      ];
    }),
  );
}

export function buildIntegrityCsv(integrity: AffiliateIntegrityReport): string {
  return toCsv(
    ["checked_at", "status", "total_products", "unique_asins", "valid_urls", "valid_bounties", "rotation_pool_size", "issue_count", "issue_scope", "issue_id", "issue_reason"],
    integrity.issues.length > 0
      ? integrity.issues.map((issue) => [
          integrity.checkedAt,
          integrity.status,
          integrity.totalProducts,
          integrity.uniqueAsins,
          integrity.validProductUrls,
          integrity.validBounties,
          integrity.rotationPoolSize,
          integrity.issueCount,
          issue.scope,
          issue.id,
          issue.reason,
        ])
      : [[
          integrity.checkedAt,
          integrity.status,
          integrity.totalProducts,
          integrity.uniqueAsins,
          integrity.validProductUrls,
          integrity.validBounties,
          integrity.rotationPoolSize,
          0,
          "none",
          "none",
          "all_checks_passed",
        ]],
  );
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=UTF-8",
      "Cache-Control": "no-store, no-cache, must-revalidate",
    },
  });
}

export async function handleCommercialAdminApi(
  request: Request,
  env: CommercialAdminEnv,
): Promise<Response> {
  if (!isAuthorizedAdmin(request, env)) {
    return jsonResponse({ error: "unauthorized", message: "Valid admin bearer token required." }, 401);
  }

  const url = new URL(request.url);
  const timezone = env.DAILY_ORACLE_TIMEZONE || DEFAULT_DAILY_ORACLE_TIMEZONE;

  if (url.pathname === "/api/shop/admin/summary" && request.method === "GET") {
    const [overrides, analytics, integrity] = await Promise.all([
      readDailyOracleOverrides(env),
      readAggregateCommercialReport(env, 14),
      readLatestIntegrityReport(env),
    ]);
    const schedule = buildDailyOracleSchedule(30, { timezone, overrides });
    const totals = analytics.reduce(
      (acc, d) => ({
        shopViews: acc.shopViews + d.shopViews,
        productViews: acc.productViews + d.productViews,
        outboundClicks: acc.outboundClicks + d.outboundClicks,
        dailyEditImpressions: acc.dailyEditImpressions + d.dailyEditImpressions,
        dailyEditClicks: acc.dailyEditClicks + d.dailyEditClicks,
      }),
      { shopViews: 0, productViews: 0, outboundClicks: 0, dailyEditImpressions: 0, dailyEditClicks: 0 },
    );
    return jsonResponse({
      catalog: {
        totalProducts: SHOP_PRODUCTS.length,
        departments: SHOP_DEPARTMENTS.map((d) => ({
          slug: d.slug,
          name: d.name,
          count: SHOP_PRODUCTS.filter((p) => p.department === d.slug).length,
        })),
      },
      totals14d: totals,
      analytics14d: analytics,
      overrides,
      schedule30d: schedule.map((s) => ({
        dateKey: s.dateKey,
        dayNumber: s.dayNumber,
        mode: s.mode,
        isOverride: s.isOverride,
        slug: s.product?.slug || null,
        asin: s.product?.asin || null,
        title: s.product?.title || s.fallbackFeature?.title || null,
      })),
      integrity,
    });
  }

  if (url.pathname === "/api/shop/admin/override" && request.method === "POST") {
    let body: { dateKey?: string; slug?: string; editorialNote?: string; fallbackEditorial?: boolean; clear?: boolean };
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: "invalid_json" }, 400);
    }
    const dateKey = String(body.dateKey || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
      return jsonResponse({ error: "invalid_date_key", message: "Expected YYYY-MM-DD" }, 400);
    }
    if (body.clear) {
      const overrides = await clearDailyOracleOverride(env, dateKey);
      return jsonResponse({ ok: true, overrides });
    }
    if (!body.fallbackEditorial && (!body.slug || !productBySlug(body.slug))) {
      return jsonResponse({ error: "invalid_product_slug" }, 400);
    }
    const overrides = await saveDailyOracleOverride(env, {
      dateKey,
      slug: body.slug?.trim(),
      editorialNote: body.editorialNote?.trim().slice(0, 320),
      fallbackEditorial: Boolean(body.fallbackEditorial),
    });
    return jsonResponse({ ok: true, overrides });
  }

  if (url.pathname === "/api/shop/admin/integrity" && request.method === "POST") {
    const report = await runAffiliateIntegrityCheck(env);
    return jsonResponse(report);
  }

  if (url.pathname === "/api/shop/admin/export" && request.method === "GET") {
    const type = url.searchParams.get("type") || "catalog";
    let csv = "";
    let filename = `oracle-mirror-${type}.csv`;
    if (type === "catalog") {
      csv = buildCatalogCsv();
    } else if (type === "rotation") {
      csv = buildRotationCsv(timezone);
    } else if (type === "analytics") {
      const analytics = await readAggregateCommercialReport(env, 30);
      csv = buildAnalyticsCsv(analytics);
    } else if (type === "integrity") {
      const integrity = await readLatestIntegrityReport(env);
      csv = buildIntegrityCsv(integrity);
    } else {
      return jsonResponse({ error: "unsupported_export_type" }, 400);
    }
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=UTF-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    });
  }

  return jsonResponse({ error: "not_found" }, 404);
}
