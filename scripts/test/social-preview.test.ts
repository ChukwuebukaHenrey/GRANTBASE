import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

test('the default preview stays within the PNG budget and changes URL when the artwork changes', () => {
  const site = new URL('../../apps/site/', import.meta.url);
  const png = readFileSync(new URL('public/social-share.png', site));
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
  assert.ok(png.length <= 100_000);
  const version = createHash('sha256').update(png).digest('hex').slice(0, 8);
  const layout = readFileSync(new URL('src/layouts/Base.astro', site), 'utf8');
  assert.ok(layout.includes('/social-share.png?v=' + version), 'Update the preview version to ' + version);
  assert.match(layout, /property="og:image" content=\{ogImage\}/);
  assert.match(layout, /name="twitter:image" content=\{ogImage\}/);
});
