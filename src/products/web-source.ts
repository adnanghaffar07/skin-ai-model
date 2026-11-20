import { hostMatches, makeCard } from './check.ts';
import { parseProductPage } from './parse.ts';
import type { Questionnaire } from '../types.ts';
import type { FindResult, Market, ProductNeed, ProductSource } from './types.ts';

/** Tells the search which sites to look at (allow-list minus sites that recently blocked us). Only a hint: code still checks every URL. */
export interface SearchHint { prefer: string[]; avoid: string[] }

/** Sites that answered 403 (bot wall) are skipped for a day, so searches do not keep proposing them. */
const BLOCK_MS = 24 * 3600_000;
const blocked = new Map<string, number>();
export const resetSiteHealth = (): void => blocked.clear();
const isBlocked = (d: string, now = Date.now()): boolean => (blocked.get(d) ?? 0) > now;

export interface WebDeps {
  /** Returns candidate product page URLs (e.g. Gemini with Google Search grounding). Untrusted. */
  search(query: string, market: Market, hint?: SearchHint): Promise<string[]>;
  /** Returns page HTML. Must respect the site's terms and robots rules. */
  fetchHtml(url: string): Promise<string>;
}

export interface WebSourceOptions {
  /** "Verified" brand/retailer domains maintained by the team. Anything else is ignored. */
  allowedDomains: string[];
  questionnaire: Questionnaire;
  maxPages?: number;
  /** Known-good product pages per routine step. Fetched and checked first; search only runs if fewer than 3 products result. */
  curated?: Record<string, string[]>;
  /** Demo only: keep products whose ingredients we could not read, even when the customer has an avoid list. */
  allowUnverifiedIngredients?: boolean;
  now?: () => Date;
}

/**
 * Finds products on allow-listed brand/retailer sites. The search step only proposes URLs;
 * name, price, image and ingredients are read from the page by code, and every safety check runs in code.
 */
export class WebProductSource implements ProductSource {
  readonly name = 'web';
  private readonly deps: WebDeps;
  private readonly opts: WebSourceOptions;
  constructor(deps: WebDeps, opts: WebSourceOptions) { this.deps = deps; this.opts = opts; }

  async find(need: ProductNeed, market: Market): Promise<FindResult> {
    const result: FindResult = { cards: [], rejected: [] };
    const query = `${need.search_text} ${market === 'CA' ? 'Canada' : 'USA'}`;
    const max = this.opts.maxPages ?? 5;
    const seen = new Set<string>();
    const hint = (): SearchHint => ({
      prefer: this.opts.allowedDomains.filter((d) => !isBlocked(d)),
      avoid: this.opts.allowedDomains.filter((d) => isBlocked(d)),
    });

    /** Fetches one page and checks it. Returns true when the site just answered 403 (a new dead end). */
    const tryUrl = async (url: string): Promise<boolean> => {
      if (!url.startsWith('https://') || !hostMatches(url, this.opts.allowedDomains)) {
        result.rejected.push({ url, reason: 'domain not on the verified list' });
        return false;
      }
      const site = this.opts.allowedDomains.find((d) => hostMatches(url, [d]))!;
      if (isBlocked(site)) { result.rejected.push({ url, reason: 'site blocked automated access recently' }); return false; }
      try {
        const html = await this.deps.fetchHtml(url);
        const check = makeCard(parseProductPage(html, url), need, url, market, this.opts.questionnaire, this.opts.now?.(), this.opts.allowUnverifiedIngredients);
        if (check.ok) result.cards.push(check.card); else result.rejected.push({ url, reason: check.reason });
      } catch (e) {
        const msg = (e as Error).message;
        result.rejected.push({ url, reason: `fetch failed: ${msg}` });
        if (/HTTP 403/.test(msg) && !isBlocked(site)) { blocked.set(site, Date.now() + BLOCK_MS); return true; }
      }
      return false;
    };

    // 1. Known-good pages first (in parallel). Same checks as any other page.
    const known = (this.opts.curated?.[need.item_code] ?? []).filter((u) => !seen.has(u));
    known.forEach((u) => seen.add(u));
    await Promise.all(known.map((u) => tryUrl(u)));
    if (result.cards.length >= 3) return result;

    // 2. Live search adds more (the model only proposes addresses; code reads and checks every page).
    for (let pass = 0; pass < 2; pass++) {
      let urls: string[] = [];
      try { urls = await this.deps.search(query, market, hint()); }
      catch (e) { result.rejected.push({ url: '(search)', reason: (e as Error).message }); return result; }

      let newBlocks = 0, tried = 0;
      for (const url of urls) {
        if (seen.has(url) || tried >= max) continue;
        seen.add(url); tried++;
        if (await tryUrl(url)) newBlocks++;
      }
      // One more search only if nothing was found and we just learned a site is a dead end.
      if (result.cards.length > 0 || newBlocks === 0) break;
    }
    return result;
  }
}
