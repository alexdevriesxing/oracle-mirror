# Amazon link remediation, December 2026

Deployment status: **not deployed** (local branch `fix/amazon-affiliate-dec2026`, not pushed).
This file lives in `docs/`. Static assets are served from `public/` only, so it is not published.

## Confirmed defects (on `master` at 3758aba)

| Defect | Source |
|---|---|
| Book identifier `1507204719` fails the ISBN-10 checksum and was linked | `src/shop-data.ts` (`the-green-witch`) |
| The builder accepted any `config` object, so a caller-supplied object could produce another tag or host | `src/affiliate.ts` |
| `AMAZON_MARKETPLACE` could change the API marketplace, after which `AMAZON_PARTNER_TAG` replaced the partner tag | `src/amazon-creators.ts` |
| The ISBN check was format-only (`^[A-Z0-9]{10}$`) | `src/affiliate.ts` |
| `noreferrer` on affiliate anchors | `src/affiliate.ts`, `src/daily-oracle-edit.ts`, `public/shop.js` |
| Delivery claims on the Prime programme card; "verified live" price and stock sentence | `src/shop-data.ts`, `src/shop-pages.ts` |
| "Verified" wording with no stored evidence, including 474 catalogue summaries | `src/shop-catalog-expanded.ts`, `src/shop-pages.ts`, `public/shop.js` |

No environment value changed shopper links on the old code with the committed configuration.

## Repairs

- Builders take the ASIN (or an approved programme path) only. Origin and tag are constants.
- API marketplace and partner tag are constants. `AMAZON_PARTNER_TAG` and `AMAZON_MARKETPLACE` remain in `wrangler.toml` but are no longer read.
- Quarantine: the catalogue entry keeps its editorial card with an empty identifier; record in `scripts/affiliate/quarantine.json`. Product page, gift finder, daily edit (including an admin override), CSV export and integrity report handle the empty identifier.
- `public/shop.js` renders a gift card link only if it matches the exact canonical tagged form, and reports a constant tag.
- `rel="sponsored nofollow noopener"` everywhere.
- Affiliate guard added (`scripts/affiliate/`), chained into `npm run build`.
- AI budget code, migrations, `wrangler.toml`, ads, consent and telemetry are unchanged.

## Reading text and analytics (source inspection, unchanged)

The telemetry client and `/api/telemetry` both keep only allow-listed fields. Question, dream and name text is not on either list; question events send lengths. One oddity: `public/script.js` calls `trackEvent("wizard_completed", describeFortuneProfile())` with a string, which spreads character keys into the in-page `dataLayer`. The wizard values are fixed choices and the allow-list drops those keys, so nothing is sent. No third-party `dataLayer` reader was found.

## Catalogue

| | Before | After |
|---|---|---|
| Entries | 534 | 534 |
| Numeric (ISBN-10) identifiers | 529 (1 invalid) | 528 (0 invalid) |
| `B0` identifiers | 5 | 5 |
| Entries with an Amazon link | 534 | 533 |
| Quarantined (editorial card only) | 0 | 1 |

## Tests and results

| Check | Before | After |
|---|---|---|
| `npm run build` | pass | pass, includes guard (46 files, 0 errors) |
| `npm run typecheck` | pass | pass |
| `npm test` | 242/242 | 251/251 |
| One-off crawl of the built Worker, outbound network blocked | not run | 1,348 of 1,349 URLs rendered, 4,876 Amazon anchors on 568 pages, 0 violations |

The 9 new tests in `tests/affiliate-remediation.test.ts` all failed before the repair. Three older test files were updated where they asserted the old contract. The one URL that did not render is the sitemap entry `/dreams/snakes` (HTTP 404 in the local crawl without bindings; not investigated). No linter is configured.

## Unconfirmed risks

- Checksum and format do not prove that an identifier matches its title. No Amazon site was accessed.
- The source comment in `shop-catalog-expanded.ts` says the entries were checked against OpenLibrary, but no response evidence is stored in the repository.
- Membership-programme paths and descriptions were not checked against current terms.
- Creators API behaviour in production was not observed.

## Owner actions

- Supply a confirmed identifier for "The Green Witch", or leave the card without a link.
- Optional: remove the two unused variables from `wrangler.toml`.

## Deployment

See `DEPLOYMENT.md`. `npm run deploy` runs the build and `wrangler deploy`. No new migration or secret.

## Commits

- `67f302e` fix: quarantine an invalid book identifier and lock Amazon link building

Reviewed independently before deployment. `npm run build`, `npm run typecheck` and `npm test` (251/251) were rerun and passed.
