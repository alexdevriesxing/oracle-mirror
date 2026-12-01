import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as affiliate from "../src/affiliate.ts";
import { fetchCatalogBatch } from "../src/amazon-creators.ts";
import { buildCatalogCsv } from "../src/commercial-admin.ts";
import { selectDailyOracleEdit } from "../src/daily-oracle-edit.ts";
import { BOUNTY_OFFERS, SHOP_PRODUCTS, productBySlug } from "../src/shop-data.ts";
import { augmentLlmsWithShop, handleShopRouteAsync, shopSitemapUrls } from "../src/shop-pages.ts";
// @ts-expect-error - plain JavaScript guard module without type declarations
import { analyseUrl, isValidAsinFormat } from "../scripts/affiliate/affiliate-rules.mjs";
// @ts-expect-error - plain JavaScript guard module without type declarations
import { inspectContent } from "../scripts/affiliate/affiliate-guard.mjs";

const CANONICAL = "https://www.amazon.com/dp/091386613X?tag=xelarindo-20";
const QUARANTINED_SLUG = "the-green-witch";
const QUARANTINED_ID = "1507204719";
const build = affiliate.buildAmazonProductUrl as (...args: unknown[]) => string;
const bounty = affiliate.buildAmazonBountyUrl as (...args: unknown[]) => string;

test("no argument or config object can replace the tag or marketplace", () => {
  const hostile = {
    channel: "instagram",
    variantAsin: "0000000000",
    config: {
      defaultTag: "someone-else-20",
      marketplaceHost: "https://www.amazon.de",
      disclosureText: "",
      channelTags: { instagram: "someone-else-21" },
    },
  };
  assert.equal(build("091386613X", hostile), CANONICAL);
  assert.equal(
    bounty("/amazonprime", hostile),
    "https://www.amazon.com/amazonprime?tag=xelarindo-20",
  );
  assert.equal("createAffiliateConfig" in affiliate, false);
  assert.equal("resolveAffiliateTag" in affiliate, false);
});

test("programme links accept only the approved paths", () => {
  for (const path of ["//example.com/amazonprime", "/amazonprime?tag=someone-else-20", "/s", "/dp/B000000000"]) {
    assert.throws(() => bounty(path), /Unapproved/, path);
  }
  for (const offer of BOUNTY_OFFERS) {
    assert.equal(bounty(offer.amazonPath), `https://www.amazon.com${offer.amazonPath}?tag=xelarindo-20`);
  }
});

test("affiliate anchors use the required rel without noreferrer", () => {
  assert.equal(affiliate.affiliateLinkAttributes("091386613X").rel, "sponsored nofollow noopener");
  assert.equal(affiliate.bountyLinkAttributes("/amazonprime").rel, "sponsored nofollow noopener");
});

test("ISBN-10 checksum failures are never turned into links", () => {
  assert.equal(affiliate.isValidAsin(QUARANTINED_ID), false);
  assert.throws(() => build(QUARANTINED_ID), /Invalid/);
});

test("environment values cannot change the API partner tag or marketplace", async () => {
  const bodies: Array<Record<string, unknown>> = [];
  const mockFetch = (async (url: unknown, init?: RequestInit) => {
    if (String(url).includes("/auth/")) {
      return new Response(JSON.stringify({ access_token: "t", expires_in: 3600 }), { status: 200 });
    }
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return new Response(JSON.stringify({ itemsResult: { items: [] } }), { status: 200 });
  }) as typeof fetch;
  await fetchCatalogBatch(
    {
      AMAZON_CREDENTIAL_ID: "test-client-id",
      AMAZON_CREDENTIAL_SECRET: "test-client-secret",
      AMAZON_PARTNER_TAG: "someone-else-20",
      AMAZON_MARKETPLACE: "www.amazon.de",
    } as never,
    ["091386613X"],
    { fetchImpl: mockFetch, partnerTag: "someone-else-21", marketplace: "www.amazon.fr" } as never,
  );
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0].partnerTag, "xelarindo-20");
  assert.equal(bodies[0].marketplace, "www.amazon.com");
});

test("every published identifier passes the shared rules and the quarantine is recorded", () => {
  const published = SHOP_PRODUCTS.filter((product) => product.asin !== "");
  for (const product of published) {
    assert.ok(isValidAsinFormat(product.asin), `${product.slug}: ${product.asin}`);
  }
  assert.equal(SHOP_PRODUCTS.length - published.length, 1);
  assert.equal(productBySlug(QUARANTINED_SLUG)?.asin, "");
  const record = JSON.parse(readFileSync(new URL("../scripts/affiliate/quarantine.json", import.meta.url), "utf8"));
  assert.equal(record.products[0].asin, QUARANTINED_ID);
  assert.match(record.products[0].reason, /checksum/i);
});

test("the quarantined edition keeps its editorial card without an Amazon link", async () => {
  const page = await (await handleShopRouteAsync(`/shop/products/${QUARANTINED_SLUG}`, {})).text();
  assert.match(page, /The Green Witch/);
  assert.doesNotMatch(page, new RegExp(`${QUARANTINED_ID}|amazon\\.com/dp/\\?`));
  assert.doesNotMatch(page, /data-shop-product="the-green-witch"[^>]*data-affiliate-click|href="https:\/\/www\.amazon\.com\/dp\/[^"]*"[^>]*data-shop-product="the-green-witch"/);
  assert.match(page, /No Amazon link is published for this edition/);

  assert.doesNotThrow(() => buildCatalogCsv());
  assert.ok(!buildCatalogCsv().includes(QUARANTINED_ID));

  const now = new Date("2026-12-01T12:00:00Z");
  const selection = selectDailyOracleEdit({
    now,
    overrides: { "2026-12-01": { dateKey: "2026-12-01", slug: QUARANTINED_SLUG } as never },
  });
  assert.notEqual(selection.product?.slug, QUARANTINED_SLUG);
  assert.ok(selection.skippedUnavailableSlugs.includes(QUARANTINED_SLUG));
});

test("every rendered shop page has only canonical Amazon links, correct rel and the disclosure", async () => {
  const problems: string[] = [];
  let anchors = 0;
  for (const path of shopSitemapUrls()) {
    const response = await handleShopRouteAsync(path, {});
    assert.equal(response.status, 200, path);
    const html = await response.text();
    assert.ok(!html.includes(QUARANTINED_ID), `${path} still shows the quarantined identifier`);
    for (const match of html.matchAll(/<a\b[^>]*\shref="(https:\/\/[^"]*amazon[^"]*)"[^>]*>/g)) {
      anchors += 1;
      const result = analyseUrl(match[1]) as { violations: string[] };
      if (result.violations.length) problems.push(`${path} ${result.violations.join(",")} ${match[1]}`);
      if (!match[0].includes('rel="sponsored nofollow noopener"')) problems.push(`${path} rel`);
    }
    const guard = inspectContent(html, "page.html") as { errors: Array<{ code: string }> };
    for (const error of guard.errors) problems.push(`${path} ${error.code}`);
    if (/verified (asin|items|editions|decks|books|amazon|print)|independently verified|verified live/i.test(html)) {
      problems.push(`${path} unsupported verification wording`);
    }
    if (/fast delivery|convenient shipping|prime shipping|two-day|same-day/i.test(html)) {
      problems.push(`${path} delivery claim`);
    }
  }
  assert.deepEqual(problems.slice(0, 10), []);
  assert.ok(anchors > 500, `expected many affiliate anchors, saw ${anchors}`);
  assert.doesNotMatch(augmentLlmsWithShop("# x"), /verified editions/);
});

test("the gift finder script only renders canonical tagged links", () => {
  const source = readFileSync(new URL("../public/shop.js", import.meta.url), "utf8");
  const pattern = source.match(/const AMAZON_PRODUCT_LINK = \/(.+)\/;/);
  assert.ok(pattern, "public/shop.js must validate links before rendering them");
  const matcher = new RegExp(pattern[1]);
  assert.ok(matcher.test(CANONICAL));
  for (const url of [
    "https://www.amazon.com/dp/091386613X?tag=someone-else-20",
    `${CANONICAL}&tag=someone-else-20`,
    "https://www.amazon.de/dp/091386613X?tag=xelarindo-20",
    "https://www.amazon.com/s?k=tarot&tag=xelarindo-20",
  ]) {
    assert.ok(!matcher.test(url), url);
  }
  assert.doesNotMatch(source, /noreferrer" data-affiliate-click|verified \$\{/);
  assert.doesNotMatch(source, /getAttribute\("data-affiliate-tag"\)/);
});
