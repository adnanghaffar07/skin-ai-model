// Ingredient reading is a safety check: a wrong or cut-off list could let a fragrance product through.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractIngredients, jsonIngredients, parseProductPage } from '../src/products/parse.ts';

const LONG = Array.from({ length: 60 }, (_, i) => `Ingredient${i}`).join(', ');

test('reads a list after "Ingredients:" and after a heading with no colon', () => {
  assert.match(extractIngredients('Ingredients: Aqua, Glycerin, Niacinamide, Zinc PCA, Panthenol, Parfum. Directions apply daily')!, /Parfum/);
  assert.match(extractIngredients('Details Ingredients Aqua, Glycerin, Niacinamide, Zinc PCA, Panthenol, Tocopherol How to use morning')!, /Tocopherol/);
});

test('a long list is read in full, so a fragrance at the end is not cut off', () => {
  const got = extractIngredients(`Ingredients: ${LONG}, Parfum. Directions: use daily`)!;
  assert.match(got, /Parfum$/);
});

test('marketing text is not accepted as an ingredient list', () => {
  assert.equal(extractIngredients('Key Ingredients: Niacinamide, Zinc. Our hero ingredients keep skin calm and bright'), null);
  assert.equal(extractIngredients('Made with the best ingredients, for you, for every day, for all skin, always, and more'), null);
  assert.equal(extractIngredients('Active ingredients: Niacinamide, Zinc, Aqua, Glycerin, Panthenol, Tocopherol'), null);
});

test('a list we cannot see the end of is rejected', () => {
  assert.equal(extractIngredients(`Ingredients: ${[LONG, LONG, LONG, LONG, LONG].join(', ')}`), null);
});

test('"Inactive Ingredients" is a real list (not skipped as "active")', () => {
  const text = 'Ingredients Active Ingredient(s) & Concentration: Octinoxate 7.5%,Zinc Oxide 9.0% Ingredient Insights : Zinc Oxide: Natural mineral compound that works as a sunscreen agent by reflecting and scattering UVA and UVB rays 5% Niacinamide (Vitamin B3): To help visibly improve skin tone Inactive Ingredients: Water, Cyclopentasiloxane, Niacinamide, Butylene Glycol, Phenoxyethanol, Fragrance. Directions apply';
  assert.match(extractIngredients(text)!, /Fragrance$/);
});

test('actives are added to the list so an active such as retinol is not missed', () => {
  const html = '<html><script type="application/ld+json">{"@type":"Product","name":"Night serum","image":"https://x.test/a.png","offers":{"price":"20","priceCurrency":"USD"}}</script><body>Active Ingredient(s): Retinol 0.3% Ingredient Insights : strong. Inactive Ingredients: Water, Glycerin, Squalane, Panthenol, Tocopherol, Phenoxyethanol.</body></html>';
  const p = parseProductPage(html, 'https://x.test/p');
  assert.match(p.ingredients_text!, /Retinol 0\.3%/);
  assert.match(p.ingredients_text!, /Phenoxyethanol/);
});

test('reads a list kept in script data, and rejects one with a long unclear item', () => {
  const ok = '<script>window.d={"ingredients":"Aqua (Water), Niacinamide, Zinc PCA, Glycerin, Tamarindus Indica Seed Gum, Phenoxyethanol, Parfum"};</script>';
  assert.match(jsonIngredients(ok)!, /Parfum$/);
  const bad = `<script>{"ingredients":"${'x'.repeat(120)}, Aqua, Glycerin, Niacinamide, Zinc PCA, Parfum, Panthenol"}</script>`;
  assert.equal(jsonIngredients(bad), null);
});

test('marketing text about ingredients is not an ingredient list', async () => {
  const { extractIngredients } = await import('../src/products/parse.ts');
  const text = 'Ingredients that are naturally present in the skin&mdash; such as amino acids, fatty acids, triglycerides, urea, ceramides, phospholipids, glycerin, saccharides, sodium PCA, and hyaluronic acid &mdash; this formulation keeps skin hydrated. Directions: apply daily.';
  assert.equal(extractIngredients(text), null);
  const glued = 'Ingredients: Zinc Oxide, water, coconut oil, shea butter, cetyl alcohol, phenoxyethanol, polyhydroxystearic acid The Good Stuff Zinc Oxide: Fragrance-free';
  assert.equal(extractIngredients(glued), null);
});

test('repeated heading and an "Active Ingredient:" label before one joined list (Derma E style) is read, actives kept', async () => {
  const { extractIngredients } = await import('../src/products/parse.ts');
  const text = 'swimming or sweating Ingredients Ingredients Active Ingredient: Zinc Oxide 19.5%, Titanium Dioxide 2.64% Aloe Barbadensis Leaf Juice, Aluminum Oxide, Ascorbic Acid, Camellia Sinensis Leaf Extract, Caprylic/Capric Triglyceride, Glycerin, Tocopherol. Directions apply liberally';
  const got = extractIngredients(text)!;
  assert.ok(got, 'list read');
  assert.match(got, /Zinc Oxide 19\.5%/);
  assert.match(got, /Tocopherol$/);
});

test('a list that is followed by a long sentence ends clearly even without a stop word (Hero style)', async () => {
  const { extractIngredients } = await import('../src/products/parse.ts');
  const sentence = 'This gentle daily formula is made for every skin type and was developed with dermatologists to be kind to your skin barrier without drying it out';
  const got = extractIngredients(`View full ingredient list water, propanediol, glycerin, panthenol, sodium chloride, allantoin, phenoxyethanol, ${sentence}`);
  assert.match(got ?? '', /phenoxyethanol$/);
});
