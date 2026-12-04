import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickProductUrls, productSitemaps, sitemapLocs } from '../src/products/sitemap.ts';

test('sitemap: reads addresses and detects an index', () => {
  const idx = '<sitemapindex><sitemap><loc>https://a.com/sitemap_products_1.xml</loc></sitemap><sitemap><loc><![CDATA[https://a.com/sitemap_pages.xml]]></loc></sitemap></sitemapindex>';
  const r = sitemapLocs(idx);
  assert.equal(r.isIndex, true);
  assert.deepEqual(r.urls, ['https://a.com/sitemap_products_1.xml', 'https://a.com/sitemap_pages.xml']);
  assert.deepEqual(productSitemaps(r.urls), ['https://a.com/sitemap_products_1.xml']);
  assert.equal(sitemapLocs('<urlset><url><loc>https://a.com/p/x?a=1&amp;b=2</loc></url></urlset>').urls[0], 'https://a.com/p/x?a=1&b=2');
});

test('sitemap: picks skin care product pages, spread out, https only', () => {
  const urls = ['https://a.com/about', 'http://a.com/products/old-cream', 'https://a.com/products/photo.jpg',
    ...Array.from({ length: 9 }, (_, i) => `https://a.com/products/gentle-cleanser-${i}`)];
  const picked = pickProductUrls(urls, 3);
  assert.equal(picked.length, 3);
  assert.ok(picked.every((u) => u.startsWith('https://a.com/products/gentle-cleanser-')));
  assert.notEqual(picked[0], picked[1]);
  assert.deepEqual(pickProductUrls(['https://a.com/about'], 3), []);
});
