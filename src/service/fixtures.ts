// DEMO ONLY. Fake products so the whole flow can be shown without store access. Never enable in production:
// the contract says prices must be read from real store pages and never invented.
import type { FindResult, Market, ProductCard, ProductNeed, ProductSource } from '../products/types.ts';

const INCI: Record<string, string> = {
  niacinamide: 'Niacinamide', azelaic_acid: 'Azelaic Acid', ceramides: 'Ceramide NP', glycerin: 'Glycerin',
  hyaluronic_acid: 'Sodium Hyaluronate', uv_filters: 'Zinc Oxide', surfactants_mild: 'Sodium Cocoyl Isethionate',
  salicylic_acid: 'Salicylic Acid', ascorbic_acid: 'Ascorbic Acid', retinol: 'Retinol', caffeine: 'Caffeine',
};
const TIERS = [
  { suffix: 'Basics', price: 8.99, fragrance: false },
  { suffix: 'Daily', price: 16.49, fragrance: false },
  { suffix: 'Luxe', price: 31.0, fragrance: true },
];

export class DemoFixtureSource implements ProductSource {
  readonly name = 'demo-fixtures';
  private readonly now: () => Date;
  constructor(now: () => Date = () => new Date()) { this.now = now; }
  async find(need: ProductNeed, market: Market): Promise<FindResult> {
    const cards: ProductCard[] = TIERS.map((t, i) => {
      const inci = ['Aqua', ...need.ingredients.map((x) => INCI[x] ?? x), 'Glycerin', ...(t.fragrance ? ['Parfum'] : []), 'Phenoxyethanol'];
      return {
        need_code: need.item_code, name: `DEMO ${need.label.replace(/\(.*?\)/g, '').trim()} ${t.suffix}`, brand: 'Demo Brand',
        price: t.price, currency: market === 'CA' ? 'CAD' : 'USD',
        image_url: `https://demo-store.invalid/img/${need.item_code}-${i + 1}.jpg`, description: 'Demo product. Not a real listing.',
        in_stock: true, source_url: `https://demo-store.invalid/p/${need.item_code}-${i + 1}`, source_domain: 'demo-store.invalid',
        fetched_at: this.now().toISOString(), ingredients_verified: true,
        detected_ingredients: [...need.ingredients, 'glycerin'], external_id: `DEMO-${need.item_code}-${i + 1}`, ingredients_inci: inci,
      };
    });
    return { cards, rejected: [] };
  }
}
