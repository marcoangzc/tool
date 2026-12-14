// Parse a CSS `transform` string (as returned by getKeyframes()) into simple numbers.
//
// We only need 2D: how far the element is moved (tx, ty in px), how much it is
// scaled (sx, sy) and how much it is rotated (rot, in degrees).
//
// Example:
//   parseTransform('translateY(36px)')          -> { tx: 0, ty: 36, sx: 1, sy: 1, rot: 0 }
//   parseTransform('rotate(-9deg) scale(1.7)')  -> { tx: 0, ty: 0, sx: 1.7, sy: 1.7, rot: -9 }

const IDENTITY = [1, 0, 0, 1, 0, 0]; // [a, b, c, d, e, f] like CSS matrix(a, b, c, d, e, f)

/** Multiply two 2D matrices (m1 then m2, same order as CSS functions are written). */
function multiply(m1, m2) {
  const [a1, b1, c1, d1, e1, f1] = m1;
  const [a2, b2, c2, d2, e2, f2] = m2;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}

/** "36px" -> 36, "0" -> 0. Returns NaN for units we cannot resolve (%, em, ...). */
function toPx(value) {
  const v = value.trim();
  if (v === '0') return 0;
  const m = v.match(/^(-?[\d.]+(?:e-?\d+)?)(px)?$/i);
  return m ? parseFloat(m[1]) : NaN;
}

/** "45deg" / "0.5turn" / "1rad" -> degrees */
function toDeg(value) {
  const v = value.trim();
  const n = parseFloat(v);
  if (v.endsWith('grad')) return n * 0.9;
  if (v.endsWith('rad')) return (n * 180) / Math.PI;
  if (v.endsWith('turn')) return n * 360;
  return n; // deg or unitless 0
}

/** Turn one CSS transform function into a matrix. Unknown functions -> null. */
function functionToMatrix(name, args) {
  const n = name.toLowerCase();
  const nums = args.map((a) => parseFloat(a));
  switch (n) {
    case 'matrix':
      return nums.slice(0, 6);
    case 'matrix3d':
      // 2D part of a 4x4 matrix: a=m11 b=m12 c=m21 d=m22 e=m41 f=m42
      return [nums[0], nums[1], nums[4], nums[5], nums[12], nums[13]];
    case 'translate':
      return [1, 0, 0, 1, toPx(args[0]), args[1] !== undefined ? toPx(args[1]) : 0];
    case 'translate3d':
      return [1, 0, 0, 1, toPx(args[0]), toPx(args[1])];
    case 'translatex':
      return [1, 0, 0, 1, toPx(args[0]), 0];
    case 'translatey':
      return [1, 0, 0, 1, 0, toPx(args[0])];
    case 'scale': {
      const sx = nums[0];
      const sy = args[1] !== undefined ? nums[1] : sx;
      return [sx, 0, 0, sy, 0, 0];
    }
    case 'scale3d':
      return [nums[0], 0, 0, nums[1], 0, 0];
    case 'scalex':
      return [nums[0], 0, 0, 1, 0, 0];
    case 'scaley':
      return [1, 0, 0, nums[0], 0, 0];
    case 'rotate':
    case 'rotatez': {
      const r = (toDeg(args[0]) * Math.PI) / 180;
      return [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0];
    }
    case 'translatez':
    case 'perspective':
      return IDENTITY;
    default:
      return null; // skew, rotateX, ... : we do not try to understand these
  }
}

/**
 * Parse a CSS transform string.
 * @param {string|undefined|null} str
 * @returns {{tx:number, ty:number, sx:number, sy:number, rot:number, unknown:boolean}}
 */
export function parseTransform(str) {
  const result = { tx: 0, ty: 0, sx: 1, sy: 1, rot: 0, unknown: false };
  if (str === undefined || str === null) return result;
  const text = String(str).trim();
  if (text === '' || text === 'none') return result;

  let m = IDENTITY;
  const re = /([a-zA-Z0-9]+)\(([^)]*)\)/g;
  let match;
  let found = false;
  while ((match = re.exec(text)) !== null) {
    found = true;
    const args = match[2].split(/\s*,\s*|\s+/).filter(Boolean);
    const fm = functionToMatrix(match[1], args);
    if (!fm || fm.some((x) => Number.isNaN(x))) {
      result.unknown = true;
      continue;
    }
    m = multiply(m, fm);
  }
  if (!found) result.unknown = true;

  const [a, b, c, d, e, f] = m;
  result.tx = e;
  result.ty = f;
  result.sx = Math.hypot(a, b);
  const det = a * d - b * c;
  result.sy = result.sx === 0 ? Math.hypot(c, d) : det / result.sx;
  result.rot = result.sx === 0 ? 0 : (Math.atan2(b, a) * 180) / Math.PI;
  // clean tiny floating point noise
  for (const k of ['tx', 'ty', 'sx', 'sy', 'rot']) {
    result[k] = Math.round(result[k] * 1000) / 1000;
    if (Object.is(result[k], -0)) result[k] = 0;
  }
  return result;
}
