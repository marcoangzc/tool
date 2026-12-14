import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyAnimation, pickEntrance } from '../src/classify.js';

// Helper: build an animation like Chrome's getKeyframes() returns it
// (Chrome fills the missing "to" keyframe with the element's normal style).
function anim(from, to = {}, extra = {}) {
  return {
    name: 'test',
    duration: 500,
    delay: 0,
    iterations: 1,
    direction: 'normal',
    originX: 0.5,
    originY: 0.5,
    keyframes: [
      { offset: 0, ...from },
      { offset: 1, opacity: '1', transform: 'none', ...to },
    ],
    ...extra,
  };
}

test('opacity only -> Fade', () => {
  const c = classifyAnimation(anim({ opacity: '0' }, { transform: undefined }));
  assert.equal(c.status, 'mapped');
  assert.equal(c.effect, 'fade');
});

test('opacity + translateY(+) -> Fly In from bottom', () => {
  const c = classifyAnimation(anim({ opacity: '0', transform: 'translateY(36px)' }));
  assert.deepEqual([c.effect, c.direction], ['fly', 'bottom']);
});

test('translateY(-) -> Fly In from top', () => {
  const c = classifyAnimation(anim({ opacity: '0', transform: 'translateY(-60px)' }));
  assert.deepEqual([c.effect, c.direction], ['fly', 'top']);
});

test('translateX(-) -> Fly In from left, translateX(+) -> from right', () => {
  assert.equal(classifyAnimation(anim({ opacity: '0', transform: 'translateX(-70px)' })).direction, 'left');
  assert.equal(classifyAnimation(anim({ opacity: '0', transform: 'translateX(70px)' })).direction, 'right');
});

test('scale (with or without opacity) -> Zoom', () => {
  assert.equal(classifyAnimation(anim({ opacity: '0', transform: 'scale(.82)' })).effect, 'zoom');
  assert.equal(classifyAnimation(anim({ transform: 'scale(0)' })).effect, 'zoom');
});

test('stamp: rotate stays the same, scale 1.7 -> 1 -> Zoom', () => {
  const c = classifyAnimation(
    anim({ opacity: '0', transform: 'rotate(-9deg) scale(1.7)' }, { transform: 'rotate(-9deg) scale(1)' })
  );
  assert.equal(c.effect, 'zoom');
});

test('scaleX from 0, origin left -> Wipe from left; origin right -> from right', () => {
  const left = classifyAnimation(anim({ transform: 'scaleX(0)' }, { opacity: undefined }, { originX: 0 }));
  assert.deepEqual([left.status, left.effect, left.direction], ['mapped', 'wipe', 'left']);
  const right = classifyAnimation(anim({ transform: 'scaleX(0)' }, {}, { originX: 1 }));
  assert.equal(right.direction, 'right');
});

test('scaleY from 0, origin top -> Wipe from top; bottom -> from bottom', () => {
  assert.equal(classifyAnimation(anim({ transform: 'scaleY(0)' }, {}, { originY: 0 })).direction, 'top');
  assert.equal(classifyAnimation(anim({ transform: 'scaleY(0)' }, {}, { originY: 1 })).direction, 'bottom');
});

test('scaleX from 0 around the centre -> unsupported, falls back to Fade', () => {
  const c = classifyAnimation(anim({ transform: 'scaleX(0)' }, {}, { originX: 0.5 }));
  assert.deepEqual([c.status, c.effect], ['fallback', 'fade']);
});

test('big rotation -> unsupported, falls back to Fade', () => {
  const c = classifyAnimation(anim({ opacity: '0', transform: 'rotate(-180deg)' }));
  assert.deepEqual([c.status, c.effect], ['fallback', 'fade']);
});

test('drop: many keyframes, ends where it started rotating -> Fly In from top', () => {
  const c = classifyAnimation({
    ...anim({}),
    keyframes: [
      { offset: 0, opacity: '0', transform: 'translateY(-460px) rotate(0deg)' },
      { offset: 0.45, opacity: '1', transform: 'translateY(0) rotate(6deg)' },
      { offset: 0.65, transform: 'translateY(0) rotate(-3.5deg)' },
      { offset: 1, opacity: '1', transform: 'translateY(0) rotate(0deg)' },
    ],
  });
  assert.deepEqual([c.effect, c.direction], ['fly', 'top']);
  assert.match(c.reason, /first and last/);
});

test('infinite loop -> skipped', () => {
  const c = classifyAnimation(anim({ transform: 'scale(1.08)' }, {}, { iterations: 'infinite' }));
  assert.equal(c.status, 'skipped');
});

test('colour change only -> skipped (not an entrance)', () => {
  const c = classifyAnimation({
    ...anim({}),
    keyframes: [
      { offset: 0, color: 'rgb(215, 236, 232)' },
      { offset: 1, color: 'rgb(255, 93, 79)' },
    ],
  });
  assert.equal(c.status, 'skipped');
  assert.match(c.reason, /color/);
});

test('animation-direction: reverse of a fade-in is a fade-OUT -> skipped', () => {
  const c = classifyAnimation(anim({ opacity: '0' }, {}, { direction: 'reverse' }));
  assert.equal(c.status, 'skipped');
});

test('pickEntrance prefers a mapped effect over a fallback or skipped one', () => {
  assert.equal(pickEntrance([{ status: 'skipped' }, { status: 'mapped' }]), 1);
  assert.equal(pickEntrance([{ status: 'fallback' }, { status: 'skipped' }]), 0);
  assert.equal(pickEntrance([{ status: 'skipped' }]), -1);
});
