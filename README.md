# anim2pptx

Turn an HTML slide deck that uses **ordinary CSS animations** into a `.pptx` whose
animations are **real, editable PowerPoint animations** — not screenshots, not video.

```bash
npx anim2pptx deck.html -o deck.pptx
```

Open the `.pptx` in PowerPoint, click **Animations → Animation Pane**, and every
element that moved on the web page now has a normal PowerPoint effect
(Fade, Fly In, Zoom, Wipe) with the same delay and duration. You can change it
like any other PowerPoint animation.

## Why

[dom-to-pptx](https://github.com/atharva9167j/dom-to-pptx) already turns HTML into
editable PowerPoint shapes, and it can add native animations — but only if you
write **its** animation classes (`fade-in`, `fly-in to-up`, `animate-delay-[300]`, ...).

Most decks don't. They use plain CSS:

```css
@keyframes rise { from { opacity: 0; transform: translateY(36px); } }
.card { animation: rise .55s ease-out .3s both; }
```

`anim2pptx` reads the animations the page **already has** (in a headless browser,
with `element.getAnimations()`), works out what each one looks like, and picks the
matching PowerPoint effect for you. No special classes needed.

## Install

Needs Node.js 18 or newer. Not published to npm yet, so install from source:

```bash
git clone https://github.com/marcoangzc/tool.git anim2pptx
cd anim2pptx
PUPPETEER_SKIP_DOWNLOAD=1 npm install
npx playwright install chromium   # first time only: the headless browser
npm link                          # optional: makes the `anim2pptx` command available
anim2pptx examples/basic.html -o out/basic.pptx
```

> Why `PUPPETEER_SKIP_DOWNLOAD=1`? `dom-to-pptx` depends on Puppeteer, which
> downloads its own Chrome on install. anim2pptx does not use it (it uses
> Playwright), so you can skip that download.

## Usage

```
anim2pptx <deck.html> [-o out.pptx] [options]

  -o, --output <file>      output .pptx (default: <deck>.pptx)
  -s, --selector <css>     what one slide is (default: "section")
      --width <px>         slide width in CSS px (default: 1920)
      --height <px>        slide height in CSS px (default: 1080)
      --notes <css>        elements inside a slide that hold speaker notes (default: "aside")
      --embed-fonts        embed web fonts into the .pptx (slower)
      --json               print the result as JSON instead of a table
  -v, --verbose            show notes for mapped animations too
```

Your deck should have one element per slide (default: each `<section>`), each
laid out at the slide size (default 1920×1080 CSS px).

From code:

```js
import { convert, formatSummary } from 'anim2pptx';
const result = await convert('deck.html', 'deck.pptx', { selector: '.slide' });
console.log(formatSummary(result.slides));
```

## Example output

`npx anim2pptx examples/basic.html -o out/basic.pptx`

```
Slide 1 (intro): 4 effect(s)
  #   element                        animation    delay  dur    PowerPoint effect
  1   h1.a-fade                      fade         0      600    Fade
  2   p.a-up                         slide-up     300    500    Fly In (from bottom)
  3   p.a-left                       from-left    600    500    Fly In (from left)
  4   div.badge.a-pop                pop          900    400    Zoom

Slide 2 (numbers): 6 effect(s)
  1   h2.a-fade                      fade         0      600    Fade
  2   span.a-fade                    fade         200    600    Fade
  3   div.bar.a-bar                  grow-bar     200    1000   Wipe (from left)
  4   span.a-fade                    fade         500    600    Fade
  5   div.bar.a-bar                  grow-bar     500    1000   Wipe (from left)
  6   p.a-up                         slide-up     1100   500    Fly In (from bottom)

Slide 3 (cards): 4 effect(s)
  1   h2.a-up                        slide-up     0      500    Fly In (from bottom)
  2   div.card.a-pop                 pop          200    400    Zoom
  3   div.card.a-pop                 pop          400    400    Zoom
  4   div.card.a-pop                 pop          600    400    Zoom
  5   p.a-pulse                      pulse        0      1200   unsupported (skipped) - repeats forever (emphasis/loop, not an entrance)

Total: 15 CSS animation(s): 14 mapped, 0 unsupported -> Fade fallback, 1 skipped
```

A bigger, real example is `examples/phishing-deck/index.html` (15 slides,
124 CSS animations: 104 become PowerPoint effects, 20 are loops or colour
changes that are skipped).

## How it works (5 steps)

1. **Open** the HTML in headless Chromium with Playwright. Each `<section>` is a slide.
2. **Collect** every CSS animation with `document.getAnimations()`: element,
   animation name, keyframes (`effect.getKeyframes()`), delay, duration and
   iteration count (`effect.getTiming()`).
3. **Classify** the keyframes: does the element fade, move, scale or grow from one
   side? → Fade / Fly In / Zoom / Wipe (table below).
4. **Plan** the timing: one effect per element, sorted by `animation-delay`. Every
   effect is *With Previous* with the CSS delay, so the slide plays by itself when
   it appears — just like the web page.
5. **Export**: stop all CSS animations (so every element is in its final place),
   let dom-to-pptx draw the slide as editable shapes, then write our own
   `<p:timing>` XML into each `ppt/slides/slideN.xml`.

More detail, with file and function names: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Supported animations

anim2pptx compares the **first** and **last** keyframe.

| CSS keyframes (start → end)                         | PowerPoint effect            |
| --------------------------------------------------- | ---------------------------- |
| only `opacity` 0 → 1                                | Fade                         |
| `translateY(+N)` → 0 (with or without opacity)      | Fly In, from bottom          |
| `translateY(-N)` → 0                                | Fly In, from top             |
| `translateX(-N)` → 0                                | Fly In, from left            |
| `translateX(+N)` → 0                                | Fly In, from right           |
| `scale(s)` → 1 (with or without opacity)            | Zoom                         |
| `scaleX(0)` → 1, `transform-origin` left / right    | Wipe, from left / right      |
| `scaleY(0)` → 1, `transform-origin` top / bottom    | Wipe, from top / bottom      |
| other entrances (big rotation, centre `scaleX`, …)  | unsupported → **Fade** (with a warning) |
| loops (`infinite`, `2`), colour, box-shadow, `--var` | unsupported → **skipped** (no effect)  |

Why are some skipped instead of falling back to Fade? A loop or a colour change
does not hide the element at the start. Turning it into a Fade entrance would make
a visible element disappear and fade in, which is wrong.

## Limitations

- **Entrance effects only.** Loops, pulses and colour changes are skipped (see Roadmap).
- **One effect per element.** If an element has two animations, the first entrance wins.
- **Fly In is PowerPoint's Fly In**: it flies from the slide edge, not the small
  36px nudge many web decks use.
- **Easing** (`ease-out`, `cubic-bezier`) is not copied; PowerPoint's default is used.
- **Nested animations**: a child with its own animation becomes its own shape and
  does not move together with its animated parent.
- **CSS animations inside `<svg>`** are skipped: dom-to-pptx draws an SVG as one picture.
- **Drawing quality** (layout, gradients, clipping) comes from dom-to-pptx. For
  example `overflow: hidden` is not clipped, so an element parked outside its box
  can show up on the slide.
- `::before` / `::after` animations are not read yet.

## Roadmap

- SVG SMIL animations (`<animateMotion>` → PowerPoint custom motion path)
- Count-up numbers (`@property --n` counters)
- Record slides we cannot convert as an MP4 and embed it (fallback)
- Emphasis / loop animations (pulse, spin, colour change → PowerPoint emphasis effects)
- Click-step fragments (reveal.js-style `fragment` → *On Click*)
- Gentler motion: map small moves to *Float In* instead of *Fly In*
- Copy easing to PowerPoint's accelerate/decelerate

## Development

```bash
npm install
npm test                 # classifier, timing XML and an end-to-end test
npm run example:basic    # writes out/basic.pptx
npm run example:phishing # writes out/phishing-deck.pptx
```

## Prior art / credits

- **[dom-to-pptx](https://github.com/atharva9167j/dom-to-pptx)** (MIT, by atharva9167j)
  — used as a normal npm dependency to draw each slide as editable shapes. Its
  native-animation feature (with its own classes) is what inspired this tool.
- **[PptxGenJS](https://github.com/gitbrent/PptxGenJS)** (MIT) — the .pptx writer
  that dom-to-pptx is built on.
- **[html2pptx](https://github.com/GX-Alex/html2pptx)** by GX-Alex — the idea of
  reading the real DOM/CSS in Chromium and writing native DrawingML. No code was
  copied (that project has no license).
- **oh-my-ppt** — the idea of sequencing effects with *With Previous* /
  *After Previous* so a slide plays on its own.
- **slidev-pptx-export** — the idea of recording slides as video as a fallback for
  what cannot be converted (on our roadmap).

## License

[MIT](LICENSE) © 2026 Ang Zi Chen
