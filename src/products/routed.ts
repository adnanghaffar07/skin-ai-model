import { EXTRA_BY_CODE } from '../rules/extras.ts';
import type { FindResult, Market, ProductNeed, ProductSource } from './types.ts';

/** Skin care needs search the skin care stores; makeup, hair, body and nail needs also search the other official brand stores. */
export class RoutedSource implements ProductSource {
  readonly name = 'routed';
  private readonly skin: ProductSource;
  private readonly extras: ProductSource;
  constructor(skin: ProductSource, extras: ProductSource) { this.skin = skin; this.extras = extras; }
  find(need: ProductNeed, market: Market): Promise<FindResult> {
    return (EXTRA_BY_CODE.has(need.item_code) ? this.extras : this.skin).find(need, market);
  }
}
