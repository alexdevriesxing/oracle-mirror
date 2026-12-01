import {
  AMAZON_ASSOCIATES_DISCLOSURE,
  DEFAULT_AFFILIATE_TAG,
  isValidAsin,
  affiliateLinkAttributes,
} from "./affiliate.ts";
import {
  type AmazonCreatorsEnv,
  type CatalogItemMetadata,
  isAuthorizedAmazonImageUrl,
} from "./amazon-creators.ts";
import { type ShopProduct, departmentBySlug, productBySlug } from "./shop-data.ts";

export const DEFAULT_DAILY_ORACLE_TIMEZONE = "Europe/Amsterdam";
export const DAILY_ORACLE_OVERRIDES_KV_KEY = "daily-oracle-edit:overrides:v1";

export interface DailyOracleEditSlot {
  dayNumber: number;
  slug: string;
  categoryLabel: string;
  editorialHook: string;
}

export interface DailyOracleOverride {
  dateKey: string;
  slug?: string;
  editorialNote?: string;
  fallbackEditorial?: boolean;
  updatedAt?: string;
}

export interface DailyOracleEditSelection {
  dateKey: string;
  timezone: string;
  dayNumber: number;
  secondsUntilMidnight: number;
  nextRolloverIso: string;
  mode: "product" | "editorial-fallback";
  isOverride: boolean;
  skippedUnavailableSlugs: string[];
  product: ShopProduct | null;
  categoryLabel: string;
  editorialContext: string;
  imageUrl: string | null;
  amazonUrl: string | null;
  disclosure: string;
  fallbackFeature: {
    title: string;
    subtitle: string;
    body: string;
    ctaLabel: string;
    ctaHref: string;
  } | null;
}

/**
 * Balanced 30-day rotation across tarot decks, oracle decks, astrology books,
 * symbolism volumes, dream journals, rune/I Ching sets, meditation instruments,
 * and celestial stationery. Ordered so consecutive days never repeat a department.
 */
export const DAILY_ORACLE_EDIT_POOL: readonly DailyOracleEditSlot[] = [
  {
    dayNumber: 1,
    slug: "rider-waite-tarot-deck",
    categoryLabel: "Classic Tarot Deck",
    editorialHook: "The 1909 Rider-Waite-Smith deck remains the clearest visual grammar for contemplative three-card spreads.",
  },
  {
    dayNumber: 2,
    slug: "bedside-dream-journal",
    categoryLabel: "Dream Journal",
    editorialHook: "Keep a dedicated clothbound notebook beside your pillow to capture fleeting symbols before morning fades them.",
  },
  {
    dayNumber: 3,
    slug: "only-astrology-book-youll-ever-need",
    categoryLabel: "Astrology Reference",
    editorialHook: "A structured desk reference for natal placements, house themes, and planetary cycles.",
  },
  {
    dayNumber: 4,
    slug: "himalayan-bazaar-singing-bowl-4in",
    categoryLabel: "Meditation Accessory",
    editorialHook: "A hand-hammered brass singing bowl offers a quiet acoustic cue to mark the start and close of evening reflection.",
  },
  {
    dayNumber: 5,
    slug: "i-ching-wilhelm-baynes",
    categoryLabel: "I Ching Classical Edition",
    editorialHook: "The landmark Wilhelm/Baynes Bollingen edition pairs poetic hexagram commentary with historical philosophical notes.",
  },
  {
    dayNumber: 6,
    slug: "man-and-his-symbols",
    categoryLabel: "Symbolism & Psychology",
    editorialHook: "Carl Jung's accessible final volume explores how recurring archetypes surface across art, myth, and dreams.",
  },
  {
    dayNumber: 7,
    slug: "celestial-journal-blue-gold",
    categoryLabel: "Reflective Stationery",
    editorialHook: "Foil-stamped celestial stationery designed for unhurried evening notes, gratitude lists, and seasonal check-ins.",
  },
  {
    dayNumber: 8,
    slug: "modern-witch-tarot-deck",
    categoryLabel: "Contemporary Tarot Deck",
    editorialHook: "Lisa Sterle translates classic Rider-Waite-Smith scenes into crisp modern vignettes for everyday journaling.",
  },
  {
    dayNumber: 9,
    slug: "retrospec-sedona-zafu-round",
    categoryLabel: "Meditation Cushion",
    editorialHook: "Supportive buckwheat-hull seating that encourages a steady, comfortable posture during quiet morning breathwork.",
  },
  {
    dayNumber: 10,
    slug: "the-inner-sky",
    categoryLabel: "Astrology Study",
    editorialHook: "Steven Forrest's lyrical guide treats the natal chart as a mirror for character, choice, and personal reflection.",
  },
  {
    dayNumber: 11,
    slug: "runes-interpret-magic-kit",
    categoryLabel: "Elder Futhark Rune Set",
    editorialHook: "Tactile Elder Futhark stones paired with an introductory booklet on historical Nordic symbolism.",
  },
  {
    dayNumber: 12,
    slug: "constellations-journal-peter-pauper",
    categoryLabel: "Celestial Stationery",
    editorialHook: "Star-map endpapers and crisp archival pages built for night-sky observations and reflective prompts.",
  },
  {
    dayNumber: 13,
    slug: "work-your-light-oracle-cards",
    categoryLabel: "Oracle Deck",
    editorialHook: "A 44-card illustrated oracle suited to gentle single-card morning questions and creative contemplation.",
  },
  {
    dayNumber: 14,
    slug: "wherever-you-go-there-you-are",
    categoryLabel: "Mindfulness Classic",
    editorialHook: "Jon Kabat-Zinn's concise essays invite grounded attention to ordinary daily moments without dogma.",
  },
  {
    dayNumber: 15,
    slug: "strange-dreams-journal",
    categoryLabel: "Dream Journal",
    editorialHook: "Structured prompts for recording recurring motifs, emotional tone, and waking associations.",
  },
  {
    dayNumber: 16,
    slug: "seventy-eight-degrees-of-wisdom",
    categoryLabel: "Tarot Literature",
    editorialHook: "Rachel Pollack's enduring masterwork traces the Major and Minor Arcana as a literary journey of self-inquiry.",
  },
  {
    dayNumber: 17,
    slug: "the-crystal-bible",
    categoryLabel: "Mineralogy & Folklore",
    editorialHook: "An illustrated pocket encyclopedia cataloging mineral specimens, geological traits, and cultural lore.",
  },
  {
    dayNumber: 18,
    slug: "night-sky-fifty-postcards",
    categoryLabel: "Celestial Gift & Stationery",
    editorialHook: "Fifty archival astronomy and constellation postcards for correspondence or quiet desk display.",
  },
  {
    dayNumber: 19,
    slug: "wild-unknown-tarot-keepsake",
    categoryLabel: "Artistic Tarot Deck",
    editorialHook: "Kim Krans's ink-and-watercolor natural history imagery pairs botanical restraint with expressive linework.",
  },
  {
    dayNumber: 20,
    slug: "total-i-ching-stephen-karcher",
    categoryLabel: "I Ching Translation",
    editorialHook: "An Eranos-rooted translation emphasizing nuance, poetic imagery, and contemplative decision-making.",
  },
  {
    dayNumber: 21,
    slug: "the-stars-ha-rey",
    categoryLabel: "Astronomy & Stargazing",
    editorialHook: "H. A. Rey's beloved constellation guide makes evening sky-watching intuitive for any season.",
  },
  {
    dayNumber: 22,
    slug: "silent-mind-tibetan-singing-bowl",
    categoryLabel: "Ritual & Sound Ambiance",
    editorialHook: "A compact tabletop singing bowl set crafted for calm acoustic atmosphere in a quiet reading corner.",
  },
  {
    dayNumber: 23,
    slug: "moonology-oracle-cards",
    categoryLabel: "Lunar Oracle Deck",
    editorialHook: "Forty-four lunar-phase cards designed for monthly reflection, seasonal pacing, and intention setting.",
  },
  {
    dayNumber: 24,
    slug: "memories-dreams-reflections",
    categoryLabel: "Reflective Memoir",
    editorialHook: "Jung's posthumous autobiography offers deep context on inner life, dream imagery, and symbolic language.",
  },
  {
    dayNumber: 25,
    slug: "futhark-handbook-edred-thorsson",
    categoryLabel: "Rune Study Guide",
    editorialHook: "Edred Thorsson's classic manual examines the 24 Elder Futhark staves through linguistic and historical lenses.",
  },
  {
    dayNumber: 26,
    slug: "mindfulness-in-plain-english",
    categoryLabel: "Meditation Guide",
    editorialHook: "Bhante Gunaratana's clear, practical introduction to seated breath awareness without unnecessary jargon.",
  },
  {
    dayNumber: 27,
    slug: "audubon-field-guide-night-sky",
    categoryLabel: "Celestial Field Guide",
    editorialHook: "Comprehensive seasonal star charts, planetary tables, and deep-sky photography for evening skywatchers.",
  },
  {
    dayNumber: 28,
    slug: "gilded-reverie-lenormand-expanded",
    categoryLabel: "Lenormand Deck",
    editorialHook: "Ciro Marchetti's 47-card Lenormand edition brings crisp allegorical clarity to classic two-card pairings.",
  },
  {
    dayNumber: 29,
    slug: "the-house-witch",
    categoryLabel: "Home Atmosphere & Ritual",
    editorialHook: "Arin Murphy-Hiscock's thoughtful guide to seasonal routines, warm home spaces, and mindful domestic craft.",
  },
  {
    dayNumber: 30,
    slug: "the-tarot-journal-peter-pauper",
    categoryLabel: "Tarot & Reflection Journal",
    editorialHook: "Guided spread pages and margin space for tracking daily draws, motifs, and personal insights over time.",
  },
];

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function resolveConfiguredTimezone(timezone?: string): string {
  const candidate = timezone?.trim() || DEFAULT_DAILY_ORACLE_TIMEZONE;
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: candidate }).format(new Date());
    return candidate;
  } catch {
    return DEFAULT_DAILY_ORACLE_TIMEZONE;
  }
}

function getZonedDateParts(now: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dateKey: string;
} {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = formatter.formatToParts(now);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value || "0");
  const year = read("year");
  const month = read("month");
  const day = read("day");
  const hour = read("hour");
  const minute = read("minute");
  const second = read("second");
  const dateKey = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return { year, month, day, hour, minute, second, dateKey };
}

export function getSecondsUntilMidnight(
  timezone = DEFAULT_DAILY_ORACLE_TIMEZONE,
  now = new Date(),
): number {
  const tz = resolveConfiguredTimezone(timezone);
  const { hour, minute, second } = getZonedDateParts(now, tz);
  const elapsedToday = hour * 3600 + minute * 60 + second;
  const remaining = 86400 - elapsedToday;
  return Math.max(30, Math.min(86400, remaining));
}

export function getDailyOracleCacheControl(
  timezone = DEFAULT_DAILY_ORACLE_TIMEZONE,
  now = new Date(),
  maxCapSeconds = 86400,
): string {
  const ttl = Math.min(maxCapSeconds, getSecondsUntilMidnight(timezone, now));
  return `public, max-age=${ttl}, s-maxage=${ttl}, must-revalidate`;
}

function dayIndexForDateKey(dateKey: string, poolLength: number): number {
  const [y, m, d] = dateKey.split("-").map(Number);
  const utcDays = Math.floor(Date.UTC(y, (m || 1) - 1, d || 1) / 86_400_000);
  return ((utcDays % poolLength) + poolLength) % poolLength;
}

export async function readDailyOracleOverrides(
  env: Pick<AmazonCreatorsEnv, "ORACLE_KV">,
): Promise<Record<string, DailyOracleOverride>> {
  if (!env.ORACLE_KV) return {};
  try {
    const raw = await env.ORACLE_KV.get<Record<string, DailyOracleOverride>>(
      DAILY_ORACLE_OVERRIDES_KV_KEY,
      "json",
    );
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

export async function saveDailyOracleOverride(
  env: Pick<AmazonCreatorsEnv, "ORACLE_KV">,
  override: DailyOracleOverride,
): Promise<Record<string, DailyOracleOverride>> {
  const current = await readDailyOracleOverrides(env);
  const next = { ...current, [override.dateKey]: { ...override, updatedAt: new Date().toISOString() } };
  if (env.ORACLE_KV) {
    await env.ORACLE_KV.put(DAILY_ORACLE_OVERRIDES_KV_KEY, JSON.stringify(next));
  }
  return next;
}

export async function clearDailyOracleOverride(
  env: Pick<AmazonCreatorsEnv, "ORACLE_KV">,
  dateKey: string,
): Promise<Record<string, DailyOracleOverride>> {
  const current = await readDailyOracleOverrides(env);
  const next = { ...current };
  delete next[dateKey];
  if (env.ORACLE_KV) {
    await env.ORACLE_KV.put(DAILY_ORACLE_OVERRIDES_KV_KEY, JSON.stringify(next));
  }
  return next;
}

function isProductAvailable(
  asin: string,
  catalogMap?: Map<string, CatalogItemMetadata>,
): boolean {
  if (!isValidAsin(asin)) return false;
  if (!catalogMap) return true;
  const meta = catalogMap.get(asin);
  if (!meta) return true;
  if (meta.status === "unavailable" || meta.available === false) return false;
  return true;
}

export function selectDailyOracleEdit(options: {
  now?: Date;
  timezone?: string;
  catalogMap?: Map<string, CatalogItemMetadata>;
  overrides?: Record<string, DailyOracleOverride>;
} = {}): DailyOracleEditSelection {
  const now = options.now || new Date();
  const timezone = resolveConfiguredTimezone(options.timezone);
  const { dateKey } = getZonedDateParts(now, timezone);
  const secondsUntilMidnight = getSecondsUntilMidnight(timezone, now);
  const nextRolloverIso = new Date(now.getTime() + secondsUntilMidnight * 1000).toISOString();
  const override = options.overrides?.[dateKey];
  const skippedUnavailableSlugs: string[] = [];

  if (override?.fallbackEditorial) {
    return {
      dateKey,
      timezone,
      dayNumber: 0,
      secondsUntilMidnight,
      nextRolloverIso,
      mode: "editorial-fallback",
      isOverride: true,
      skippedUnavailableSlugs,
      product: null,
      categoryLabel: "Editorial Reflection",
      editorialContext:
        override.editorialNote ||
        "Pause for a quiet three-card evening reflection with our free interactive tarot library.",
      imageUrl: null,
      amazonUrl: null,
      disclosure: AMAZON_ASSOCIATES_DISCLOSURE,
      fallbackFeature: {
        title: "The Art of Quiet Reflection: Three-Card Evening Practice",
        subtitle: "Oracle Mirror Original Editorial",
        body:
          override.editorialNote ||
          "No physical purchase is ever required to reflect clearly. Settle into a calm three-card spread or record a recurring dream motif in your private Mirror Journal.",
        ctaLabel: "Open Free Tarot Spreads",
        ctaHref: "/tarot/advanced",
      },
    };
  }

  // Check overridden product first if present and available
  if (override?.slug) {
    const overriddenProduct = productBySlug(override.slug);
    if (overriddenProduct && isProductAvailable(overriddenProduct.asin, options.catalogMap)) {
      const meta = options.catalogMap?.get(overriddenProduct.asin);
      const imageUrl = isAuthorizedAmazonImageUrl(meta?.primaryImage?.url)
        ? meta!.primaryImage!.url
        : null;
      const attrs = affiliateLinkAttributes(overriddenProduct.asin);
      return {
        dateKey,
        timezone,
        dayNumber: 0,
        secondsUntilMidnight,
        nextRolloverIso,
        mode: "product",
        isOverride: true,
        skippedUnavailableSlugs,
        product: overriddenProduct,
        categoryLabel: departmentBySlug(overriddenProduct.department)?.name || "Curated Edition",
        editorialContext: override.editorialNote || overriddenProduct.whyItFits,
        imageUrl,
        amazonUrl: attrs.href,
        disclosure: AMAZON_ASSOCIATES_DISCLOSURE,
        fallbackFeature: null,
      };
    }
    if (overriddenProduct) {
      skippedUnavailableSlugs.push(overriddenProduct.slug);
    }
  }

  const startIdx = dayIndexForDateKey(dateKey, DAILY_ORACLE_EDIT_POOL.length);
  for (let offset = 0; offset < DAILY_ORACLE_EDIT_POOL.length; offset++) {
    const slot = DAILY_ORACLE_EDIT_POOL[(startIdx + offset) % DAILY_ORACLE_EDIT_POOL.length];
    const product = productBySlug(slot.slug);
    if (!product) continue;
    if (!isProductAvailable(product.asin, options.catalogMap)) {
      skippedUnavailableSlugs.push(product.slug);
      continue;
    }
    const meta = options.catalogMap?.get(product.asin);
    const imageUrl = isAuthorizedAmazonImageUrl(meta?.primaryImage?.url)
      ? meta!.primaryImage!.url
      : null;
    const attrs = affiliateLinkAttributes(product.asin);
    return {
      dateKey,
      timezone,
      dayNumber: slot.dayNumber,
      secondsUntilMidnight,
      nextRolloverIso,
      mode: "product",
      isOverride: false,
      skippedUnavailableSlugs,
      product,
      categoryLabel: slot.categoryLabel,
      editorialContext: slot.editorialHook,
      imageUrl,
      amazonUrl: attrs.href,
      disclosure: AMAZON_ASSOCIATES_DISCLOSURE,
      fallbackFeature: null,
    };
  }

  return {
    dateKey,
    timezone,
    dayNumber: 0,
    secondsUntilMidnight,
    nextRolloverIso,
    mode: "editorial-fallback",
    isOverride: false,
    skippedUnavailableSlugs,
    product: null,
    categoryLabel: "Editorial Reflection",
    editorialContext:
      "An original Oracle Mirror reflection feature while catalog availability refreshes.",
    imageUrl: null,
    amazonUrl: null,
    disclosure: AMAZON_ASSOCIATES_DISCLOSURE,
    fallbackFeature: {
      title: "The Art of Quiet Reflection: Three-Card Evening Practice",
      subtitle: "Oracle Mirror Original Editorial",
      body: "No physical purchase is ever required to reflect clearly. Explore a calm three-card spread, cast the I Ching coins, or study Elder Futhark symbolism free of charge.",
      ctaLabel: "Open Free Tarot Spreads",
      ctaHref: "/tarot/advanced",
    },
  };
}

export function buildDailyOracleSchedule(
  days = 30,
  options: {
    startDate?: Date;
    timezone?: string;
    catalogMap?: Map<string, CatalogItemMetadata>;
    overrides?: Record<string, DailyOracleOverride>;
  } = {},
): DailyOracleEditSelection[] {
  const start = options.startDate || new Date();
  const schedule: DailyOracleEditSelection[] = [];
  for (let i = 0; i < days; i++) {
    const date = new Date(start.getTime() + i * 86_400_000);
    schedule.push(
      selectDailyOracleEdit({
        now: date,
        timezone: options.timezone,
        catalogMap: options.catalogMap,
        overrides: options.overrides,
      }),
    );
  }
  return schedule;
}

export function renderDailyOracleEditCard(selection: DailyOracleEditSelection): string {
  if (selection.mode === "editorial-fallback" || !selection.product || !selection.amazonUrl) {
    const fb = selection.fallbackFeature!;
    return `<section id="daily-oracle-edit" class="daily-oracle-edit" aria-labelledby="daily-oracle-edit-title" data-daily-oracle-edit="fallback" data-daily-edit-id="${esc(selection.dateKey)}">
      <div class="daily-oracle-edit-inner">
        <div class="daily-oracle-edit-emblem" aria-hidden="true"><span>&#10022;</span><small>Editorial</small></div>
        <div class="daily-oracle-edit-copy">
          <p class="daily-oracle-edit-kicker">The Daily Oracle Edit &middot; ${esc(selection.dateKey)}</p>
          <h2 id="daily-oracle-edit-title">${esc(fb.title)}</h2>
          <p class="daily-oracle-edit-context">${esc(fb.body)}</p>
          <div class="daily-oracle-edit-actions">
            <a href="${esc(fb.ctaHref)}" class="btn-gold">${esc(fb.ctaLabel)}</a>
            <a href="/shop" class="btn-ghost">Browse Emporium</a>
          </div>
          <p class="daily-oracle-edit-disclosure">${esc(selection.disclosure)}</p>
        </div>
      </div>
    </section>`;
  }

  const p = selection.product;
  const mediaHtml = selection.imageUrl
    ? `<a class="daily-oracle-edit-media" href="/shop/products/${esc(p.slug)}">
        <img src="${esc(selection.imageUrl)}" alt="${esc(p.title)} by ${esc(p.creator)}" loading="lazy" decoding="async">
      </a>`
    : `<a class="daily-oracle-edit-media daily-oracle-edit-emblem" href="/shop/products/${esc(p.slug)}" aria-label="${esc(p.title)}">
        <span aria-hidden="true">${esc(p.artworkGlyph)}</span>
        <small>${esc(p.format)}</small>
      </a>`;

  return `<section id="daily-oracle-edit" class="daily-oracle-edit" aria-labelledby="daily-oracle-edit-title" data-daily-oracle-edit="product" data-daily-edit-id="${esc(selection.dateKey)}:${esc(p.slug)}" data-shop-product="${esc(p.slug)}" data-shop-department="${esc(p.department)}">
    <div class="daily-oracle-edit-inner">
      ${mediaHtml}
      <div class="daily-oracle-edit-copy">
        <p class="daily-oracle-edit-kicker">The Daily Oracle Edit &middot; ${esc(selection.categoryLabel)} &middot; ${esc(selection.dateKey)}</p>
        <h2 id="daily-oracle-edit-title"><a href="/shop/products/${esc(p.slug)}">${esc(p.title)}</a></h2>
        <p class="daily-oracle-edit-creator">By ${esc(p.creator)} &middot; ${esc(p.format)}</p>
        <p class="daily-oracle-edit-context">${esc(selection.editorialContext)}</p>
        <p class="daily-oracle-edit-grounded">${esc(p.groundedNote)}</p>
        <div class="daily-oracle-edit-actions">
          <a class="shop-amazon-btn" href="${esc(selection.amazonUrl)}" target="_blank" rel="sponsored nofollow noopener" data-affiliate-click data-daily-oracle-click="true" data-daily-edit-id="${esc(selection.dateKey)}:${esc(p.slug)}" data-shop-product="${esc(p.slug)}" data-shop-department="${esc(p.department)}" data-asin="${esc(p.asin)}" data-affiliate-tag="${DEFAULT_AFFILIATE_TAG}">Check Current Price on Amazon &#8599;</a>
          <a class="btn-ghost" href="/shop/products/${esc(p.slug)}">Editorial Notes</a>
        </div>
        <p class="daily-oracle-edit-disclosure">${esc(selection.disclosure)} Rotates daily at midnight ${esc(selection.timezone)}.</p>
      </div>
    </div>
  </section>`;
}
