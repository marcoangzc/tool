import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTransform } from '../src/transform.js';

test('none / empty is identity', () => {
  for (const s of [undefined, null, '', 'none']) {
    const t = parseTransform(s);
    assert.deepEqual([t.tx, t.ty, t.sx, t.sy, t.rot], [0, 0, 1, 1, 0]);
  }
});

test('translate functions', () => {
  assert.equal(parseTransform('translateY(36px)').ty, 36);
  assert.equal(parseTransform('translateX(-70px)').tx, -70);
  const t = parseTransform('translate(10px, 20px)');
  assert.deepEqual([t.tx, t.ty], [10, 20]);
});

test('scale functions', () => {
  assert.deepEqual(
    (({ sx, sy }) => [sx, sy])(parseTransform('scale(.82)')),
    [0.82, 0.82]
  );
  const x = parseTransform('scaleX(0)');
  assert.deepEqual([x.sx, x.sy], [0, 1]);
  const y = parseTransform('scaleY(0)');
  assert.deepEqual([y.sx, y.sy], [1, 0]);
});

test('rotate + scale keeps both', () => {
  const t = parseTransform('rotate(-9deg) scale(1.7)');
  assert.equal(t.rot, -9);
  assert.equal(t.sx, 1.7);
  assert.equal(t.sy, 1.7);
});

test('matrix() from getComputedStyle', () => {
  const t = parseTransform('matrix(1, 0, 0, 1, 0, 36)');
  assert.equal(t.ty, 36);
});

test('percent units are flagged unknown', () => {
  assert.equal(parseTransform('translateY(100%)').unknown, true);
});
