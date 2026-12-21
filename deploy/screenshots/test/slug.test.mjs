import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slugify } from '../lib/slug.mjs';

test('slugify turns punctuation runs into one dash', () => {
  assert.equal(slugify('Who are you? (signed in)'), 'who-are-you-signed-in');
  assert.equal(slugify('feature/Add_Chat#12'), 'feature-add-chat-12');
});

test('slugify gives x for nothing usable', () => {
  assert.equal(slugify('///'), 'x');
  assert.equal(slugify(''), 'x');
});

test('slugify cuts to 60 characters without a trailing dash', () => {
  const slug = slugify(`${'a'.repeat(59)} ${'b'.repeat(140)}`);
  assert.equal(slug.length, 59);
  assert.ok(!slug.endsWith('-'));
  assert.equal(slugify('a'.repeat(200)).length, 60);
});
