# Architecture

anim2pptx is a small pipeline. Every step is one file in `src/`.

```
deck.html
   │
   │ 1. open           src/convert.js      openDeck()
   ▼
headless Chromium page (Playwright)
   │
   │ 2. collect        src/collect.js      collectAnimationsInPage()     (runs in the page)
   ▼
[{ slide, elements: [{ element, animations: [{ name, keyframes, delay, duration, ... }] }] }]
   │
   │ 3. classify       src/classify.js     classifyAnimation()           (pure function)
   │ 4. plan           src/convert.js      planSlides()                  (pure function)
   ▼
[{ slide, rows (for the table), effects: [{ effect, direction, delay, duration, tag }] }]
   │
   │ 5a. freeze + tag  src/collect.js      prepareForExportInPage()      (runs in the page)
   │ 5b. draw shapes   src/collect.js      exportInPage()  -> dom-to-pptx exportToPptx()
   │ 5c. timing        src/patch.js        patchPptx()  + src/timing.js buildTimingXml()
   ▼
out.pptx
   │
   │ 6. summary        src/report.js       formatSummary()
   ▼
table in the terminal
```

`bin/anim2pptx.js` only reads the command-line options, calls `convert()` and prints
the table.

## 1. Open — `openDeck()` in `src/convert.js`

Launches Chromium with Playwright, sets the viewport to the slide size
(default 1920×1080) and loads the file. It waits for `load` and for
`document.fonts.ready` so text is measured with the right fonts.

## 2. Collect — `collectAnimationsInPage()` in `src/collect.js`

This function is sent into the browser with `page.evaluate()`, so it cannot use
imports. It:

- finds the slides with `document.querySelectorAll(selector)`;
- loops over `document.getAnimations()` (every running CSS animation);
- for each one reads `effect.getKeyframes()` and `effect.getTiming()`.
  Chrome fills in the missing `to {}` keyframe with the element's normal style,
  so `@keyframes rise { from { opacity: 0 } }` comes back with both ends;
- stores the element's `transform-origin` as a fraction (0 = left/top, 1 = right/bottom),
  which the Wipe rule needs;
- marks each animated element with `data-a2p-id="N"` so we can find it again.

## 3. Classify — `classifyAnimation()` in `src/classify.js`

A pure function (no browser), so it is easy to unit test
(`test/classify.test.js`). It compares the first and last keyframe:

| check (in this order)                               | result                          |
| --------------------------------------------------- | ------------------------------- |
| repeats (iterations ≠ 1)                            | skipped (loop / emphasis)       |
| nothing hides the element at the start              | skipped (colour, shadow, ...)   |
| transform it can't read, or rotation > 15°          | fallback: Fade                  |
| `scaleX` from 0, origin left/right                  | Wipe from left/right            |
| `scaleY` from 0, origin top/bottom                  | Wipe from top/bottom            |
| scale changes                                       | Zoom                            |
| moves (`translate`)                                 | Fly In from the side it starts  |
| only opacity rises                                  | Fade                            |

`src/transform.js` → `parseTransform()` turns a CSS transform string like
`rotate(-9deg) scale(1.7)` into numbers `{ tx, ty, sx, sy, rot }` by multiplying
the 2D matrices of each function.

## 4. Plan — `planSlides()` in `src/convert.js`

- One PowerPoint entrance per element: `pickEntrance()` picks the first animation
  that is `mapped` (else the first `fallback`).
- Elements inside an `<svg>` are skipped (dom-to-pptx draws the SVG as one picture).
- Each chosen effect gets a unique **tag** number (90001, 90002, ...). See step 5.
- Effects are sorted by delay, then by reading order.
- It also builds `rows`: one row per CSS animation, for the summary table.

## 5. Export

### 5a. `prepareForExportInPage()` in `src/collect.js`

- Adds `* { animation: none !important }` so every element sits in its final
  place (dom-to-pptx skips elements with `opacity: 0`, and a half-finished
  transform would put shapes in the wrong place).
- Pauses SVG SMIL animations.
- Puts dom-to-pptx's own attributes on each planned element:
  `data-pptx-animation="fade-in"` and `data-pptx-animation-duration="<tag>"`.
- Turns `<aside>` (or `--notes`) into speaker notes (`data-pptx-notes`) and
  `data-transition="fade"` into dom-to-pptx's `slide-transition-fade` class.

### 5b. `exportInPage()` in `src/collect.js`

Loads `dom-to-pptx/dist/dom-to-pptx.bundle.js` into the page and calls
`domToPptx.exportToPptx(slides, { skipDownload: true, ... })`. The resulting
.pptx comes back to Node as base64.

### 5c. `patchPptx()` in `src/patch.js` and `buildTimingXml()` in `src/timing.js`

**Why post-process instead of using dom-to-pptx's animations directly?**
dom-to-pptx's timing builder always makes the first effect *On Click*, chains
*After Previous* delays (each delay is added to the previous duration, not measured
from slide start), and only knows its own effect names. We need effects that start
on their own at the exact CSS delay, so we write `<p:timing>` ourselves.

The hard part is knowing **which shapes** belong to which HTML element: one `<div>`
can become several shapes (a background box, a text box, an image). dom-to-pptx
knows this mapping, and it writes each tagged element's "duration" into the XML.
So we gave every element a unique fake duration (the tag), and `shapesByTag()`
reads it back:

```xml
<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="7" dur="90003"/>
  <p:tgtEl><p:spTgt spid="12"/></p:tgtEl>      →  tag 90003 = shape 12
```

Then for each slide `patchPptx()`:

1. builds `[{ spid, effect, direction, delay, duration }]` for all shapes of all effects;
2. calls `buildTimingXml()`, which writes:

```
tmRoot
  mainSeq
    group   <cond delay="indefinite"/> + <cond evt="onBegin"> → starts on slide arrival
      sub-group delay 0
        effect  nodeType="withEffect"  delay = CSS animation-delay
        ...
```

   Effects use PowerPoint's own presets, so PowerPoint shows them by name and you can edit them:

| effect | presetID | presetSubtype                              | behaviours                              |
| ------ | -------- | ------------------------------------------ | --------------------------------------- |
| Fade   | 10       | 0                                          | `animEffect filter="fade"`              |
| Fly In | 2        | top 1, right 2, bottom 4, left 8           | `anim ppt_x` / `ppt_y` from off-slide   |
| Zoom   | 53       | 16 (object centre)                         | `anim ppt_w`/`ppt_h` from 0 + fade      |
| Wipe   | 22       | top 1, right 2, bottom 4, left 8           | `animEffect filter="wipe(down/left/up/right)"` |

3. `setTiming()` replaces dom-to-pptx's `<p:timing>` (or inserts it before `</p:sld>`);
4. `renameShapes()` names animated shapes like `rise: Research ...`, so the
   Animation Pane is readable;
5. zips everything again with JSZip.

## 6. Summary — `formatSummary()` in `src/report.js`

Prints one table per slide: element, animation name, delay, duration and the
PowerPoint effect (or why it was skipped). `--json` prints the same data as JSON.

## Tests

- `test/transform.test.js` — `parseTransform()`
- `test/classify.test.js` — keyframes → effect rules
- `test/timing.test.js` — `buildTimingXml()`, `shapesByTag()`, `setTiming()`, `renameShapes()`
- `test/e2e.test.js` — converts `examples/basic.html`, unzips the .pptx and checks
  every slide has an auto-start `<p:timing>` with the expected effects.

Run them with `npm test` (Node's built-in test runner).
