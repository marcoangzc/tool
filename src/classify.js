// Look at one CSS animation's keyframes and decide which PowerPoint entrance
// effect is the closest match.
//
// Input (what collectAnimations() in src/collect.js gives us for one animation):
//   {
//     name: 'rise',
//     duration: 550, delay: 300,            // milliseconds
//     iterations: 1,                        // number or 'infinite'
//     direction: 'normal',                  // CSS animation-direction
//     keyframes: [{ offset: 0, opacity: '0', transform: 'translateY(36px)' },
//                 { offset: 1, opacity: '1', transform: 'none' }],
//     originX: 0.5, originY: 0.5            // transform-origin as a fraction of the box (0 = left/top)
//   }
//
// Output:
//   {
//     status: 'mapped' | 'fallback' | 'skipped',
//     effect: 'fade' | 'fly' | 'zoom' | 'wipe' | null,
//     direction: 'bottom' | 'top' | 'left' | 'right' | null,   // "comes in FROM" this side
//     label: 'Fly In (from bottom)',
//     reason: 'why we chose this' (only for fallback / skipped / notes)
//   }
//
// status meaning:
//   mapped   -> we understood it, it becomes a matching PowerPoint effect
//   fallback -> it is an entrance we do not understand; we use Fade so the element still appears
//   skipped  -> it is not an entrance (a loop, a colour change, ...); no PowerPoint effect

import { parseTransform } from './transform.js';

const META_KEYS = new Set(['offset', 'computedOffset', 'easing', 'composite']);
const MOVE_PX = 1; // ignore moves smaller than 1px
const SCALE_EPS = 0.01;
const ZERO_SCALE = 0.05; // treat scale <= 0.05 as "starts from nothing"
const MAX_ROT_DEG = 15; // bigger rotation change -> not a simple entrance

export const EFFECT_LABELS = {
  fade: 'Fade',
  fly: 'Fly In',
  zoom: 'Zoom',
  wipe: 'Wipe',
};

export function effectLabel(effect, direction) {
  if (!effect) return '-';
  const base = EFFECT_LABELS[effect] || effect;
  return direction ? `${base} (from ${direction})` : base;
}

function num(v, fallback) {
  if (v === undefined || v === null || v === '') return fallback;
  const n = parseFloat(v);
  return Number.isNaN(n) ? fallback : n;
}

/** Pick the keyframe at `offset` (0 or 1). Chrome always fills both ends, but be safe. */
function keyframeAt(keyframes, offset) {
  const exact = keyframes.find((k) => (k.computedOffset ?? k.offset) === offset);
  if (exact) return exact;
  return offset === 0 ? keyframes[0] : keyframes[keyframes.length - 1];
}

function result(status, effect, direction, reason) {
  const label = status === 'skipped' ? 'unsupported (skipped)' : effectLabel(effect, direction);
  return {
    status,
    effect,
    direction: direction || null,
    label: status === 'fallback' ? `unsupported -> ${label}` : label,
    reason: reason || '',
  };
}

/**
 * Classify one animation.
 * @param {object} anim
 */
export function classifyAnimation(anim) {
  const keyframes = Array.isArray(anim.keyframes) ? anim.keyframes : [];
  if (keyframes.length === 0) return result('skipped', null, null, 'no keyframes');

  const iterations = anim.iterations === 'infinite' ? Infinity : num(anim.iterations, 1);
  if (iterations !== 1) {
    return result('skipped', null, null, `repeats ${iterations === Infinity ? 'forever' : iterations + ' times'} (emphasis/loop, not an entrance)`);
  }

  // Which properties does this animation change?
  const props = new Set();
  for (const k of keyframes) for (const key of Object.keys(k)) if (!META_KEYS.has(key)) props.add(key);
  const otherProps = [...props].filter((p) => p !== 'opacity' && p !== 'transform');

  let first = keyframeAt(keyframes, 0);
  let last = keyframeAt(keyframes, 1);
  if (anim.direction === 'reverse' || anim.direction === 'alternate-reverse') [first, last] = [last, first];

  const op0 = num(first.opacity, 1);
  const op1 = num(last.opacity, 1);
  const t0 = parseTransform(first.transform);
  const t1 = parseTransform(last.transform);

  const fadesIn = op0 < op1 - 0.01;
  const dx = t0.tx - t1.tx; // where it starts, relative to where it ends
  const dy = t0.ty - t1.ty;
  const moves = Math.abs(dx) >= MOVE_PX || Math.abs(dy) >= MOVE_PX;
  const scalesX = Math.abs(t0.sx - t1.sx) > SCALE_EPS;
  const scalesY = Math.abs(t0.sy - t1.sy) > SCALE_EPS;
  const rotates = Math.abs(t0.rot - t1.rot) > MAX_ROT_DEG;
  const startsHidden = fadesIn || moves || scalesX || scalesY;

  if (!startsHidden) {
    const what = otherProps.length ? `changes ${otherProps.join(', ')}` : 'no opacity/transform change';
    return result('skipped', null, null, `not an entrance (${what})`);
  }
  if (t0.unknown || t1.unknown) {
    return result('fallback', 'fade', null, 'transform uses functions or units we cannot read');
  }
  if (rotates) {
    return result('fallback', 'fade', null, `rotates ${Math.round(t0.rot - t1.rot)}deg`);
  }

  const notes = [];
  if (otherProps.length) notes.push(`ignored: ${otherProps.join(', ')}`);
  if (keyframes.length > 2) notes.push(`only first and last of ${keyframes.length} keyframes used`);
  const note = notes.join('; ');

  // 1. Grows from nothing along ONE axis -> Wipe
  const fromZeroX = t0.sx <= ZERO_SCALE && t1.sx > ZERO_SCALE;
  const fromZeroY = t0.sy <= ZERO_SCALE && t1.sy > ZERO_SCALE;
  if (fromZeroX && !scalesY && !moves) {
    const ox = anim.originX ?? 0.5;
    if (ox <= 0.25) return result('mapped', 'wipe', 'left', note);
    if (ox >= 0.75) return result('mapped', 'wipe', 'right', note);
    return result('fallback', 'fade', null, 'scaleX grows from the centre (no matching Wipe)');
  }
  if (fromZeroY && !scalesX && !moves) {
    const oy = anim.originY ?? 0.5;
    if (oy <= 0.25) return result('mapped', 'wipe', 'top', note);
    if (oy >= 0.75) return result('mapped', 'wipe', 'bottom', note);
    return result('fallback', 'fade', null, 'scaleY grows from the centre (no matching Wipe)');
  }

  // 2. Changes size (both axes) -> Zoom
  if (scalesX || scalesY) {
    if (scalesX !== scalesY) {
      return result('fallback', 'fade', null, 'scales only one axis and does not start from 0');
    }
    const extra = moves ? 'movement ignored' : '';
    return result('mapped', 'zoom', null, [note, extra].filter(Boolean).join('; '));
  }

  // 3. Moves -> Fly In from the side it starts on
  if (moves) {
    let direction;
    if (Math.abs(dy) >= Math.abs(dx)) direction = dy > 0 ? 'bottom' : 'top';
    else direction = dx > 0 ? 'right' : 'left';
    return result('mapped', 'fly', direction, note);
  }

  // 4. Only opacity -> Fade
  if (fadesIn) return result('mapped', 'fade', null, note);

  return result('fallback', 'fade', null, 'unknown entrance');
}

/**
 * Given all animations on ONE element, choose the one that becomes the
 * PowerPoint entrance effect. PowerPoint gives each shape one entrance.
 * Returns the index into `classified`, or -1 if none qualifies.
 */
export function pickEntrance(classified) {
  let idx = classified.findIndex((c) => c.status === 'mapped');
  if (idx === -1) idx = classified.findIndex((c) => c.status === 'fallback');
  return idx;
}
