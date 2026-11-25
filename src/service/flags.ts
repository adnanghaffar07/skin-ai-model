// Flags the app uses to warn people about ingredients they said they avoid.
// From a full ingredient list when we have one; otherwise from the product name and description (less certain).
export type IngredientFlag = 'fragrance' | 'retinol' | 'exfoliating_acid' | 'essential_oil';
export type FlagBasis = 'ingredient_list' | 'name_and_description';

const FRAGRANCE = /\b(fragrance|parfum|perfume|aroma|limonene|linalool|geraniol|citronellol|eugenol|coumarin|benzyl salicylate|hexyl cinnamal)\b/i;
const NO_FRAGRANCE = /\b(fragrance|parfum|perfume|scent)[\s-]*free\b|\bfree (?:of|from)[^.;]{0,80}\b(fragrance|parfum|perfume)\b|\bunscented\b|\bwithout (?:added )?(?:fragrance|perfume|parfum)\b|\bno (?:added )?(?:fragrance|perfume|parfum)\b/gi;
const RETINOL = /\b(retinol|retinal|retinaldehyde|retinyl|retinoic|retinoid|tretinoin|adapalene|hydroxypinacolone retinoate)\b/i;
const ACID = /\b(salicylic|glycolic|lactic|mandelic|malic|tartaric|gluconolactone|lactobionic)\b[\s-]*(acid)?|\b(aha|bha|pha)s?\b|\b(alpha|beta|poly)[\s-]*hydroxy\b/i;
const ACID_STRICT = /\b(salicylic acid|glycolic acid|lactic acid|mandelic acid|malic acid|tartaric acid|gluconolactone|lactobionic acid)\b|\b(alpha|beta|poly)[\s-]*hydroxy/i;
const ESSENTIAL = /\bessential oils?\b|\b(lavandula|mentha|melaleuca|eucalyptus|rosmarinus|cymbopogon|pelargonium|cinnamomum|salvia sclarea|boswellia|santalum|cedrus|juniperus|cananga|pogostemon|thymus|origanum|citrus (?:aurantium|limon|paradisi|grandis|reticulata|nobilis|medica)|rosa damascena)\b[^,;]*\boil\b|\b(tea tree|peppermint|lavender|eucalyptus|rosemary|ylang[\s-]ylang|bergamot|lemongrass|clove|cinnamon|orange|lemon|grapefruit|sandalwood|patchouli)\s+(?:leaf |flower |peel |bark |bud )?oil\b/i;

export function ingredientFlags(inci: string[] | null, name: string, description: string | null): { flags: IngredientFlag[]; basis: FlagBasis } {
  const fromList = Boolean(inci && inci.length);
  const raw = fromList ? inci!.join(', ') : `${name}. ${description ?? ''}`;
  // "Fragrance-free" in marketing text must not raise a fragrance flag.
  const text = fromList ? raw : raw.replace(NO_FRAGRANCE, ' ');
  const flags: IngredientFlag[] = [];
  if (FRAGRANCE.test(text) || (!fromList && /\b(scented|essential oil blend)\b/i.test(text))) flags.push('fragrance');
  if (RETINOL.test(text)) flags.push('retinol');
  if ((fromList ? ACID_STRICT : ACID).test(text)) flags.push('exfoliating_acid');
  if (ESSENTIAL.test(text)) flags.push('essential_oil');
  return { flags, basis: fromList ? 'ingredient_list' : 'name_and_description' };
}
