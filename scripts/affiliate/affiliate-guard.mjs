#!/usr/bin/env node
// Commercial integrity guard. Scans build output and/or source for structural Amazon affiliate defects.
// Zero dependencies, no network access. Exit code 1 only for confirmed structural errors.
// Usage: node affiliate-guard.mjs [--config affiliate-guard.config.json] [dir-or-file...]
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyseUrl, extractAmazonUrls, isTemplateUrl, REQUIRED_DISCLOSURE, BLOCKING } from './affiliate-rules.mjs';

const SCAN_EXTENSIONS = new Set(['.html', '.htm', '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.json', '.csv', '.astro', '.svelte', '.vue', '.xml', '.txt', '.toml', '.yml', '.yaml']);
const SKIP_DIRS = new Set(['node_modules', '.git', '.wrangler', '.astro', '.cache', 'coverage', 'playwright-report', 'test-results', '.vercel', '.turbo']);
const MAX_BYTES = 30 * 1024 * 1024;

function globToRegExp(glob) {
  const source = glob.split('**').map((part) => part.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*');
  return new RegExp(`(^|/)${source}($|/)`);
}

async function* walk(path) {
  const info = await stat(path);
  if (info.isFile()) { yield path; return; }
  for (const entry of await readdir(path, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* walk(join(path, entry.name));
    } else if (entry.isFile()) {
      yield join(path, entry.name);
    }
  }
}

const visibleText = (html) => html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').toLowerCase();

export function inspectContent(content, filePath, options = {}) {
  const errors = [];
  const warnings = [];
  const isHtml = /\.html?$/i.test(filePath);
  let productLinks = 0;

  for (const url of extractAmazonUrls(content)) {
    if (isTemplateUrl(url)) continue;
    const result = analyseUrl(url);
    if (result.kind === 'non-store' || result.kind === 'bare-host') continue;
    if (result.kind === 'product') productLinks += 1;
    for (const code of result.violations) {
      (BLOCKING.has(code) ? errors : warnings).push({ code, detail: result.url });
    }
  }

  if (/creatorsDisableRedirect/.test(content) && !options.allowRedirectParamMention) {
    errors.push({ code: 'REDIRECT_DISABLED_PARAM_IN_SOURCE', detail: 'creatorsDisableRedirect string present' });
  }

  if (isHtml) {
    const anchors = [...content.matchAll(/<a\b[^>]*\shref\s*=\s*["']https?:\/\/(?:www\.)?amazon\.[a-z.]+\/(?:dp|gp|s\b|b\b|amazonprime|hz)[^"']*["'][^>]*>/gi)].map((m) => m[0]);
    for (const anchor of anchors) {
      if (!/\srel\s*=\s*["'][^"']*\bsponsored\b/i.test(anchor)) errors.push({ code: 'MISSING_REL_SPONSORED', detail: anchor.slice(0, 160) });
    }
    if (anchors.length && !options.disclosureInjectedAtRuntime && !visibleText(content).includes(REQUIRED_DISCLOSURE.toLowerCase())) {
      errors.push({ code: 'MISSING_DISCLOSURE', detail: `page has ${anchors.length} Amazon link(s) and no required disclosure sentence` });
    }
    if (anchors.length) {
      for (const block of content.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
        try { JSON.parse(block[1]); } catch { errors.push({ code: 'INVALID_STRUCTURED_DATA', detail: block[1].slice(0, 120) }); }
        if (/"AggregateRating"|"aggregateRating"/.test(block[1])) warnings.push({ code: 'RATING_STRUCTURED_DATA_ON_AFFILIATE_PAGE', detail: 'verify the rating is genuine and our own' });
        if (/"@type"\s*:\s*"(?:Offer|AggregateOffer)"/.test(block[1])) warnings.push({ code: 'OFFER_STRUCTURED_DATA_ON_AFFILIATE_PAGE', detail: 'verify the offer is our own product, never an Amazon price' });
      }
    }
  }
  return { errors, warnings, productLinks };
}

export async function runGuard({ roots, exclude = [], allow = [], baseDir = process.cwd(), ...options }) {
  const excluded = exclude.map(globToRegExp);
  const errors = [];
  const warnings = [];
  let files = 0;
  let productLinks = 0;
  for (const root of roots) {
    let exists = true;
    try { await stat(resolve(baseDir, root)); } catch { exists = false; }
    if (!exists) { errors.push({ file: root, code: 'SCAN_ROOT_MISSING', detail: 'configured scan root does not exist (build first?)' }); continue; }
    for await (const file of walk(resolve(baseDir, root))) {
      const rel = relative(baseDir, file).replace(/\\/g, '/');
      if (!SCAN_EXTENSIONS.has(extname(file).toLowerCase())) continue;
      if (excluded.some((re) => re.test(rel))) continue;
      const info = await stat(file);
      if (info.size > MAX_BYTES) { warnings.push({ file: rel, code: 'FILE_TOO_LARGE_SKIPPED', detail: `${info.size} bytes` }); continue; }
      const content = await readFile(file, 'utf8');
      files += 1;
      if (!/amazon|amzn|creatorsDisableRedirect/i.test(content)) continue;
      const result = inspectContent(content, rel, options);
      productLinks += result.productLinks;
      const permitted = (item) => allow.some((rule) => rule.code === item.code && item.detail.includes(rule.match) && (!rule.file || rel.includes(rule.file)));
      errors.push(...result.errors.filter((e) => !permitted(e)).map((e) => ({ file: rel, ...e })));
      warnings.push(...result.warnings.map((w) => ({ file: rel, ...w })));
    }
  }
  return { files, productLinks, errors, warnings };
}

function groupCounts(items) {
  return items.reduce((acc, item) => ({ ...acc, [item.code]: (acc[item.code] || 0) + 1 }), {});
}

async function main() {
  const args = process.argv.slice(2);
  let configPath = null;
  const roots = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--config') { configPath = args[i + 1]; i += 1; } else roots.push(args[i]);
  }
  const config = configPath ? JSON.parse(await readFile(configPath, 'utf8')) : {};
  const result = await runGuard({ ...config, roots: roots.length ? roots : config.roots || ['.'] });
  const limit = 40;
  for (const e of result.errors.slice(0, limit)) console.error(`ERROR ${e.code} ${e.file}\n      ${e.detail}`);
  if (result.errors.length > limit) console.error(`... ${result.errors.length - limit} more errors`);
  console.log(JSON.stringify({ filesScanned: result.files, productLinkOccurrences: result.productLinks, errors: groupCounts(result.errors), warnings: groupCounts(result.warnings) }));
  process.exitCode = result.errors.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
