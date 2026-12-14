// The whole pipeline in one place: HTML in, .pptx out.
//
//   1. openDeck()            open the HTML in headless Chromium (Playwright)
//   2. collectAnimations     find every CSS animation per slide       (src/collect.js)
//   3. classifyAnimation     keyframes -> Fade / Fly In / Zoom / Wipe (src/classify.js)
//   4. planSlides()          pick one effect per element, sort by delay
//   5. exportPptx + patchPptx  dom-to-pptx draws the shapes, we write <p:timing> (src/patch.js)

import { writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { classifyAnimation, pickEntrance } from './classify.js';
import { collectAnimationsInPage, prepareForExportInPage, exportInPage } from './collect.js';
import { patchPptx } from './patch.js';

const require = createRequire(import.meta.url);
const TAG_BASE = 90001; // unique "duration" tags start here (see prepareForExportInPage)

export const DEFAULTS = {
  selector: 'section',
  width: 1920,
  height: 1080,
  notesSelector: 'aside',
  embedFonts: false,
  settleMs: 300,
};

/** Where is the dom-to-pptx browser bundle? (dist/dom-to-pptx.bundle.js) */
function domToPptxBundlePath() {
  const main = require.resolve('dom-to-pptx'); // .../dom-to-pptx/dist/dom-to-pptx.cjs
  return path.join(path.dirname(main), 'dom-to-pptx.bundle.js');
}

/**
 * Step 4: decide what each slide's PowerPoint animations will be.
 * Pure function (no browser), so it is easy to test.
 *
 * @param {Array} slides output of collectAnimationsInPage
 * @returns {Array<{index:number, id:string|null, rows:Array, effects:Array}>}
 *   rows    = one row per CSS animation, for the summary table
 *   effects = one entry per element that gets a PowerPoint effect, sorted by delay
 */
export function planSlides(slides) {
  let tag = TAG_BASE;
  return slides.map((slide) => {
    const rows = [];
    const effects = [];
    for (const el of slide.elements) {
      const classified = el.animations.map((a) => classifyAnimation(a));
      let chosen = pickEntrance(classified);
      let blockReason = '';
      if (el.insideSvg) blockReason = 'element is inside an <svg> (drawn as one picture)';
      if (el.isSlide) blockReason = 'the slide itself is animated';
      if (blockReason) chosen = -1;
      let chosenRow = null;

      el.animations.forEach((a, i) => {
        const c = classified[i];
        let status = c.status;
        let label = c.label;
        let reason = c.reason;
        if (blockReason && status !== 'skipped') {
          status = 'skipped';
          label = 'unsupported (skipped)';
          reason = blockReason;
        } else if (i !== chosen && status !== 'skipped') {
          status = 'skipped';
          label = 'unsupported (skipped)';
          reason = 'element already has an entrance effect from another animation';
        }
        const row = {
          element: el.element,
          text: el.text,
          name: a.name,
          delay: Math.round(a.delay),
          duration: Math.round(a.duration),
          status,
          label,
          reason,
        };
        rows.push(row);
        if (i === chosen) chosenRow = row;
      });

      if (chosen !== -1) {
        const a = el.animations[chosen];
        const c = classified[chosen];
        effects.push({
          a2pId: el.a2pId,
          tag: tag++,
          domIndex: el.domIndex,
          effect: c.effect,
          direction: c.direction,
          delay: Math.max(0, Math.round(a.delay)),
          duration: Math.max(1, Math.round(a.duration)),
          name: `${a.name}: ${el.text || el.element}`.slice(0, 60),
          row: chosenRow,
        });
      }
    }
    // Play order: by delay, then by reading order on the page.
    effects.sort((x, y) => x.delay - y.delay || x.domIndex - y.domIndex);
    return { index: slide.index, id: slide.id, rows, effects };
  });
}

async function openDeck(input, opts) {
  const launchOptions = {};
  // Let Chromium reach web fonts through the same proxy as Node, if one is set.
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  if (proxy) launchOptions.proxy = { server: proxy };
  const browser = await chromium.launch(launchOptions);
  const page = await browser.newPage({ viewport: { width: opts.width, height: opts.height } });
  const url = /^https?:\/\//.test(input) ? input : pathToFileURL(path.resolve(input)).href;
  await page.goto(url, { waitUntil: 'load', timeout: 60000 });
  await page.evaluate(() => document.fonts && document.fonts.ready);
  return { browser, page };
}

/**
 * Convert one HTML deck to .pptx.
 * @param {string} input  path or URL of the HTML file
 * @param {string} output path of the .pptx to write
 * @param {object} [options] see DEFAULTS
 * @returns {Promise<{slides:Array, output:string}>}
 */
export async function convert(input, output, options = {}) {
  const opts = { ...DEFAULTS, ...options };
  const { browser, page } = await openDeck(input, opts);
  try {
    // 2. collect
    const collected = await page.evaluate(collectAnimationsInPage, { selector: opts.selector });
    if (collected.length === 0) {
      throw new Error(`No slides found: nothing matches the selector "${opts.selector}".`);
    }

    // 3 + 4. classify and plan
    const plans = planSlides(collected);

    // 5a. freeze the page and tag elements for dom-to-pptx
    const plan = plans.flatMap((s) => s.effects.map((e) => ({ a2pId: e.a2pId, tag: e.tag })));
    await page.evaluate(prepareForExportInPage, {
      selector: opts.selector,
      plan,
      notesSelector: opts.notesSelector || null,
    });
    await page.waitForTimeout(opts.settleMs);

    // 5b. let dom-to-pptx draw the slides as editable shapes
    await page.addScriptTag({ path: domToPptxBundlePath() });
    const widthIn = 13.333;
    const heightIn = Math.round((widthIn * opts.height * 1000) / opts.width) / 1000;
    const base64 = await page.evaluate(exportInPage, {
      selector: opts.selector,
      options: { width: widthIn, height: heightIn, autoEmbedFonts: !!opts.embedFonts },
    });

    // 5c. write our own <p:timing> into every slide
    const { buffer, slides: patched } = await patchPptx(Buffer.from(base64, 'base64'), plans);
    plans.forEach((p, i) => {
      for (const e of p.effects) {
        const n = patched[i]?.shapesFound.get(e.tag) ?? 0;
        e.shapes = n;
        if (e.row && n === 0) {
          e.row.status = 'skipped';
          e.row.label = 'unsupported (skipped)';
          e.row.reason = 'no PowerPoint shape was drawn for this element';
        }
      }
    });

    await mkdir(path.dirname(path.resolve(output)), { recursive: true });
    await writeFile(output, buffer);
    return { slides: plans, output };
  } finally {
    await browser.close();
  }
}
