import type { ProductType } from '../types.ts';
import type { ExtraType } from '../rules/extras.ts';

export type Market = 'US' | 'CA';

/** What the customer needs, derived from the routine. This is the search brief. */
export interface ProductNeed {
  item_code: string;
  type: ProductType | ExtraType;
  label: string;
  ingredients: string[];
  reason: string;
  /** Free-text used to look for products. */
  search_text: string;
  /** Set when the caller asked for out-of-stock products too (limits.include_out_of_stock). */
  include_out_of_stock?: boolean;
}

/** A product found on a brand/retailer page. Every field except `reason_notes` comes from the page, never the model. */
export interface ProductCard {
  need_code: string;
  name: string;
  brand: string | null;
  price: number;
  currency: 'USD' | 'CAD';
  image_url: string;
  description: string | null;
  in_stock: boolean | null;
  source_url: string;
  source_domain: string;
  fetched_at: string;
  /** false when the page had no ingredient list we could read. */
  ingredients_verified: boolean;
  detected_ingredients: string[];
  /** Store's own product id (SKU) when the page shows one. */
  external_id?: string | null;
  /** Full ingredient list in label order, or null when the page had none. */
  ingredients_inci?: string[] | null;
}

export interface ParsedPage {
  name: string | null;
  brand: string | null;
  price: number | null;
  currency: string | null;
  image_url: string | null;
  description: string | null;
  in_stock: boolean | null;
  ingredients_text: string | null;
  looks_prescription_only: boolean;
  sku?: string | null;
}

export interface Rejected { url: string; reason: string }
export interface FindResult { cards: ProductCard[]; rejected: Rejected[] }

/** Anything that can find real products for a need. Web, company catalog database, or a mock. */
export interface ProductSource {
  readonly name: string;
  find(need: ProductNeed, market: Market): Promise<FindResult>;
}
