// Functions that run INSIDE the headless browser page (via page.evaluate).
//
// Playwright sends each function's source code to the browser, so they must not
// use anything from outside their own body (no imports, no outer variables).

/**
 * Step 2 of the pipeline: find every CSS animation inside each slide.
 *
 * Uses the Web Animations API:
 *   document.getAnimations()       -> every running animation on the page
 *   animation.effect.getKeyframes() -> the @keyframes, with missing from/to filled in by the browser
 *   animation.effect.getTiming()   -> duration, delay, iteration count, direction
 *
 * Each animated element gets a `data-a2p-id` attribute so we can find it again later.
 *
 * @param {{selector: string}} args
 * @returns {Array<{index:number, id:string|null, elements:Array<object>}>}
 */
export function collectAnimationsInPage({ selector }) {
  const slides = Array.from(document.querySelectorAll(selector));
  const result = slides.map((slide, index) => ({ index, id: slide.id || null, elements: [] }));
  const records = new Map(); // element -> record
  let nextId = 0;

  const describe = (el) => {
    const tag = el.tagName.toLowerCase();
    const cls = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).join('.') : '';
    return tag + (el.id ? '#' + el.id : '') + cls;
  };
  const fraction = (px, size) => {
    const n = parseFloat(px);
    if (!size || Number.isNaN(n)) return 0.5;
    return Math.round((n / size) * 1000) / 1000;
  };

  for (const anim of document.getAnimations()) {
    const effect = anim.effect;
    if (!effect || !effect.target || typeof effect.getKeyframes !== 'function') continue;
    if (typeof CSSTransition !== 'undefined' && anim instanceof CSSTransition) continue;
    if (effect.pseudoElement) continue; // ::before/::after animations are not supported yet
    const el = effect.target;
    const slideIndex = slides.findIndex((s) => s === el || s.contains(el));
    if (slideIndex === -1) continue;

    let record = records.get(el);
    if (!record) {
      const style = getComputedStyle(el);
      const [ox, oy] = style.transformOrigin.split(' ');
      const width = el.offsetWidth ?? el.getBoundingClientRect().width;
      const height = el.offsetHeight ?? el.getBoundingClientRect().height;
      record = {
        a2pId: String(nextId++),
        slideIndex,
        domIndex: 0,
        element: describe(el),
        text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40),
        insideSvg: !!el.closest('svg') && el.tagName.toLowerCase() !== 'svg',
        isSlide: slides[slideIndex] === el,
        originX: fraction(ox, width),
        originY: fraction(oy, height),
        animations: [],
      };
      el.setAttribute('data-a2p-id', record.a2pId);
      records.set(el, record);
      result[slideIndex].elements.push(record);
    }

    const timing = effect.getTiming();
    const keyframes = effect.getKeyframes().map((k) => {
      const clean = {};
      for (const [key, value] of Object.entries(k)) {
        if (value === null || value === undefined) continue;
        clean[key] = typeof value === 'number' ? value : String(value);
      }
      return clean;
    });
    record.animations.push({
      name: anim.animationName || anim.id || '(script animation)',
      duration: typeof timing.duration === 'number' ? timing.duration : 0,
      delay: timing.delay || 0,
      iterations: timing.iterations === Infinity ? 'infinite' : timing.iterations,
      direction: timing.direction,
      keyframes,
      originX: record.originX,
      originY: record.originY,
    });
  }

  // Remember document order so ties in delay keep the reading order.
  const all = Array.from(document.querySelectorAll('[data-a2p-id]'));
  for (const slide of result) {
    for (const r of slide.elements) {
      r.domIndex = all.findIndex((e) => e.getAttribute('data-a2p-id') === r.a2pId);
    }
  }
  return result;
}

/**
 * Step 5a: get the page ready for dom-to-pptx.
 *  - stop every CSS animation, so each element is drawn in its final resting place
 *  - pause SVG (SMIL) animations at time 0
 *  - mark the elements that will get a PowerPoint effect with dom-to-pptx's
 *    data-pptx-* attributes. The "duration" we give is a unique tag number,
 *    which lets us find each element's shape ids in the exported XML later.
 *  - turn notes elements (e.g. <aside>) into dom-to-pptx speaker notes
 *  - turn data-transition="fade|push|..." into dom-to-pptx transition classes
 *
 * @param {{selector:string, plan:Array<{a2pId:string, tag:number}>, notesSelector:string|null}} args
 */
export function prepareForExportInPage({ selector, plan, notesSelector }) {
  const freeze = document.createElement('style');
  freeze.id = 'a2p-freeze';
  freeze.textContent =
    '*, *::before, *::after { animation: none !important; transition: none !important; }';
  document.head.appendChild(freeze);

  for (const svg of document.querySelectorAll('svg')) {
    try {
      svg.pauseAnimations();
      svg.setCurrentTime(0);
    } catch {
      /* not every svg supports SMIL control */
    }
  }

  // Make sure no element is picked up by dom-to-pptx unless we planned it.
  for (const el of document.querySelectorAll('[data-pptx-animation]')) el.removeAttribute('data-pptx-animation');

  let tagged = 0;
  for (const item of plan) {
    const el = document.querySelector(`[data-a2p-id="${item.a2pId}"]`);
    if (!el) continue;
    el.setAttribute('data-pptx-animation', 'fade-in');
    el.setAttribute('data-pptx-animation-duration', String(item.tag));
    el.setAttribute('data-pptx-animation-delay', '0');
    el.setAttribute('data-pptx-animation-start', 'click');
    el.setAttribute('data-pptx-animation-build', 'all');
    tagged++;
  }

  let notes = 0;
  const slides = Array.from(document.querySelectorAll(selector));
  for (const slide of slides) {
    if (notesSelector) {
      for (const n of slide.querySelectorAll(notesSelector)) {
        n.setAttribute('data-pptx-notes', '');
        n.setAttribute('hidden', '');
        n.style.display = 'none';
        notes++;
      }
    }
    const t = slide.getAttribute('data-transition');
    if (t && /^[a-z-]+$/.test(t)) slide.classList.add(`slide-transition-${t}`);
  }
  return { tagged, notes, slides: slides.length };
}

/**
 * Step 5b: run dom-to-pptx in the page and hand the .pptx back as base64.
 * Needs the dom-to-pptx browser bundle to be loaded (window.domToPptx).
 */
export async function exportInPage({ selector, options }) {
  const slides = Array.from(document.querySelectorAll(selector));
  const blob = await window.domToPptx.exportToPptx(slides, { ...options, skipDownload: true });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}
