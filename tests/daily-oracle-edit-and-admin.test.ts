import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_AFFILIATE_TAG,
  buildAmazonProductUrl,
  createAffiliateConfig,
} from "../src/affiliate.ts";
import { runAffiliateIntegrityCheck } from "../src/affiliate-integrity.ts";
import { type CatalogItemMetadata } from "../src/amazon-creators.ts";
import {
  buildAnalyticsCsv,
  buildCatalogCsv,
  buildRotationCsv,
  handleCommercialAdminApi,
  recordAggregateCommercialEvent,
} from "../src/commercial-admin.ts";
import {
  DAILY_ORACLE_EDIT_POOL,
  buildDailyOracleSchedule,
  getDailyOracleCacheControl,
  getSecondsUntilMidnight,
  renderDailyOracleEditCard,
  selectDailyOracleEdit,
} from "../src/daily-oracle-edit.ts";
import { SHOP_PRODUCTS, productBySlug } from "../src/shop-data.ts";
import { injectShopDiscovery } from "../src/shop-pages.ts";

function createMemoryKv(): KVNamespace {
  const store = new Map<string, string>();
  return {
    async get(key: string, type?: string) {
      const val = store.get(key);
      if (val === undefined) return null;
      return type === "json" ? JSON.parse(val) : val;
    },
    async put(key: string, value: string) {
      store.set(key, String(value));
    },
    async delete(key: string) {
      store.delete(key);
    },
  } as unknown as KVNamespace;
}

test("affiliate tag xelarindo-20 cannot be replaced by social channel overrides on www.amazon.com", () => {
  const config = createAffiliateConfig({
    defaultTag: "wrong-default-20",
    channelTags: {
      website: "wrong-web-20",
      instagram: "wrong-ig-20",
      facebook: "wrong-fb-20",
      pinterest: "wrong-pin-20",
      threads: "wrong-th-20",
      tiktok: "wrong-tt-20",
      youtube: "wrong-yt-20",
    },
  });
  for (const channel of ["website", "instagram", "facebook", "pinterest", "threads", "tiktok", "youtube"] as const) {
    assert.equal(
      buildAmazonProductUrl("091386613X", { channel, config }),
      `https://www.amazon.com/dp/091386613X?tag=${DEFAULT_AFFILIATE_TAG}`,
    );
  }
});

test("Daily Oracle Edit 30-day rotation is balanced, deterministic, timezone-aware, and skips unavailable items", () => {
  assert.equal(DAILY_ORACLE_EDIT_POOL.length, 30);
  const schedule = buildDailyOracleSchedule(30, {
    startDate: new Date("2026-11-01T12:00:00Z"),
    timezone: "Europe/Amsterdam",
  });
  assert.equal(schedule.length, 30);

  const uniqueSlugs = new Set(schedule.map((s) => s.product?.slug));
  assert.equal(uniqueSlugs.size, 30, "30-day schedule should feature 30 distinct products");

  for (let i = 1; i < schedule.length; i++) {
    assert.notEqual(
      schedule[i].product?.department,
      schedule[i - 1].product?.department,
      `Consecutive days ${i - 1} and ${i} should not repeat department`,
    );
  }

  // Midnight Europe/Amsterdam rollover check (CET is UTC+1 in November)
  const beforeMidnight = selectDailyOracleEdit({
    now: new Date("2026-11-29T22:55:00Z"), // 23:55 Amsterdam
    timezone: "Europe/Amsterdam",
  });
  const afterMidnight = selectDailyOracleEdit({
    now: new Date("2026-11-29T23:05:00Z"), // 00:05 Amsterdam next day
    timezone: "Europe/Amsterdam",
  });
  assert.equal(beforeMidnight.dateKey, "2026-11-29");
  assert.equal(afterMidnight.dateKey, "2026-11-30");
  assert.notEqual(beforeMidnight.product?.slug, afterMidnight.product?.slug);

  const ttl = getSecondsUntilMidnight("Europe/Amsterdam", new Date("2026-11-29T22:55:00Z"));
  assert.ok(ttl <= 360 && ttl >= 240, `Expected ~300s until midnight, got ${ttl}`);
  const cacheControl = getDailyOracleCacheControl("Europe/Amsterdam", new Date("2026-11-29T22:55:00Z"));
  assert.match(cacheControl, /max-age=\d+, s-maxage=\d+/);

  // Unavailable-product skipping
  const baseSel = selectDailyOracleEdit({ now: new Date("2026-11-29T12:00:00Z") });
  const unavailableMap = new Map<string, CatalogItemMetadata>([
    [
      baseSel.product!.asin,
      {
        asin: baseSel.product!.asin,
        marketplace: "www.amazon.com",
        title: null,
        creator: null,
        detailPageUrl: null,
        primaryImage: null,
        variantImages: [],
        available: false,
        status: "unavailable",
        fetchedAt: Date.now(),
      },
    ],
  ]);
  const skippedSel = selectDailyOracleEdit({
    now: new Date("2026-11-29T12:00:00Z"),
    catalogMap: unavailableMap,
  });
  assert.equal(skippedSel.mode, "product");
  assert.notEqual(skippedSel.product?.slug, baseSel.product?.slug);
  assert.ok(skippedSel.skippedUnavailableSlugs.includes(baseSel.product!.slug));

  // Editorial fallback when override sets fallbackEditorial
  const fallbackSel = selectDailyOracleEdit({
    now: new Date("2026-11-29T12:00:00Z"),
    overrides: {
      "2026-11-29": { dateKey: "2026-11-29", fallbackEditorial: true },
    },
  });
  assert.equal(fallbackSel.mode, "editorial-fallback");
  const fallbackHtml = renderDailyOracleEditCard(fallbackSel);
  assert.match(fallbackHtml, /The Art of Quiet Reflection/);
  assert.doesNotMatch(fallbackHtml, /amazon\.com\/dp/);

  // Homepage injection includes #daily-oracle-edit and Amazon Associates disclosure
  const injected = injectShopDiscovery("<html><body><a href=\"/archive\" class=\"nav-link\" data-nav=\"archive\">Archive</a><!-- Choose Your Realm --></body></html>");
  assert.match(injected, /id="daily-oracle-edit"/);
  assert.match(injected, /As an Amazon Associate I earn from qualifying purchases\./);
  assert.match(injected, /tag=xelarindo-20/);
});

test("affiliate integrity check passes across all products, bounties, and rotation slots", async () => {
  const kv = createMemoryKv();
  const report = await runAffiliateIntegrityCheck({ ORACLE_KV: kv });
  assert.equal(report.status, "pass", `Integrity issues: ${JSON.stringify(report.issues)}`);
  assert.equal(report.totalProducts, SHOP_PRODUCTS.length);
  assert.equal(report.uniqueAsins, SHOP_PRODUCTS.length);
  assert.equal(report.validProductUrls, SHOP_PRODUCTS.length);
  assert.equal(report.issueCount, 0);
});

test("commercial admin enforces bearer auth, manages overrides, records aggregate analytics, and exports CSVs", async () => {
  const kv = createMemoryKv();
  const env = { ORACLE_KV: kv, ORACLE_ADMIN_TOKEN: "test-secret-token-123" };

  // Unauthorized without token
  const unauth = await handleCommercialAdminApi(new Request("https://www.oraclemirror.com/api/shop/admin/summary"), env);
  assert.equal(unauth.status, 401);

  // Record aggregate commercial events
  await recordAggregateCommercialEvent(env, "shop_view", {});
  await recordAggregateCommercialEvent(env, "daily_oracle_edit_impression", {});
  await recordAggregateCommercialEvent(env, "affiliate_outbound_click", {
    shop_department: "tarot-oracle",
    shop_product: "rider-waite-tarot-deck",
  });
  await recordAggregateCommercialEvent(env, "daily_oracle_edit_click", {});

  // Set future override
  const overrideRes = await handleCommercialAdminApi(
    new Request("https://www.oraclemirror.com/api/shop/admin/override", {
      method: "POST",
      headers: {
        Authorization: "Bearer test-secret-token-123",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        dateKey: "2026-12-15",
        slug: "bedside-dream-journal",
        editorialNote: "Featured winter solstice dream reflection journal.",
      }),
    }),
    env,
  );
  assert.equal(overrideRes.status, 200);

  // Summary endpoint
  const summaryRes = await handleCommercialAdminApi(
    new Request("https://www.oraclemirror.com/api/shop/admin/summary", {
      headers: { Authorization: "Bearer test-secret-token-123" },
    }),
    env,
  );
  assert.equal(summaryRes.status, 200);
  const summary = (await summaryRes.json()) as {
    totals14d: { shopViews: number; outboundClicks: number; dailyEditImpressions: number; dailyEditClicks: number };
    overrides: Record<string, { slug: string }>;
  };
  assert.equal(summary.totals14d.shopViews, 1);
  assert.equal(summary.totals14d.outboundClicks, 1);
  assert.equal(summary.totals14d.dailyEditImpressions, 1);
  assert.equal(summary.totals14d.dailyEditClicks, 1);
  assert.equal(summary.overrides["2026-12-15"]?.slug, "bedside-dream-journal");

  // CSV exports
  const csvRes = await handleCommercialAdminApi(
    new Request("https://www.oraclemirror.com/api/shop/admin/export?type=catalog", {
      headers: { Authorization: "Bearer test-secret-token-123" },
    }),
    env,
  );
  assert.equal(csvRes.status, 200);
  assert.match(csvRes.headers.get("Content-Type") || "", /text\/csv/);
  const csvText = await csvRes.text();
  assert.match(csvText, /https:\/\/www\.amazon\.com\/dp\/091386613X\?tag=xelarindo-20/);
  assert.ok(buildRotationCsv().includes("Europe/Amsterdam"));
  assert.ok(buildCatalogCsv().includes("xelarindo-20"));
  assert.ok(buildAnalyticsCsv([]).startsWith("date_utc,shop_views"));
  assert.ok(productBySlug("rider-waite-tarot-deck"));
});
