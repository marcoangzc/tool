// End-to-end: convert examples/basic.html and look inside the .pptx.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { convert } from '../src/convert.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/** Count the PowerPoint effects in a slide, grouped by preset: { '10': 3, '2': 1, ... } */
function effectsByPreset(slideXml) {
  const timing = (slideXml.match(/<p:timing\b[\s\S]*<\/p:timing>/) || [''])[0];
  const out = {};
  for (const m of timing.matchAll(/presetID="(\d+)" presetClass="entr"/g)) out[m[1]] = (out[m[1]] || 0) + 1;
  return { timing, out };
}

test('basic.html -> .pptx with native auto-start animations', { timeout: 120000 }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'anim2pptx-'));
  const output = path.join(dir, 'basic.pptx');
  const result = await convert(path.join(root, 'examples/basic.html'), output);

  // what the planner decided (one effect per animated element)
  assert.deepEqual(
    result.slides.map((s) => s.effects.length),
    [4, 6, 4]
  );

  const zip = await JSZip.loadAsync(await readFile(output));
  assert.ok(zip.file('[Content_Types].xml'), 'is a valid pptx zip');
  const slideFiles = Object.keys(zip.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f));
  assert.equal(slideFiles.length, 3);

  const s1 = effectsByPreset(await zip.file('ppt/slides/slide1.xml').async('string'));
  const s2 = effectsByPreset(await zip.file('ppt/slides/slide2.xml').async('string'));
  const s3 = effectsByPreset(await zip.file('ppt/slides/slide3.xml').async('string'));

  for (const s of [s1, s2, s3]) {
    assert.match(s.timing, /<p:timing>/);
    assert.match(s.timing, /evt="onBegin"/, 'starts without a click');
    assert.doesNotMatch(s.timing, /clickEffect/);
  }

  // Slide 1: Fade, Fly In (bottom), Fly In (left), Zoom
  assert.deepEqual(s1.out, { 10: 1, 2: 2, 53: 1 });
  assert.match(s1.timing, /presetID="2" presetClass="entr" presetSubtype="4"/);
  assert.match(s1.timing, /presetID="2" presetClass="entr" presetSubtype="8"/);

  // Slide 2: 3 Fades, 1 Fly In, 2 bars as Wipe (each bar may be drawn as several shapes)
  assert.equal(s2.out['10'], 3);
  assert.equal(s2.out['2'], 1);
  assert.ok(s2.out['22'] >= 2, 'bars become Wipe');

  // Slide 3: Fly In + 3 Zooms; the infinite pulse is skipped
  assert.deepEqual(s3.out, { 2: 1, 53: 3 });
  const skipped = result.slides[2].rows.filter((r) => r.status === 'skipped');
  assert.equal(skipped.length, 1);
  assert.equal(skipped[0].name, 'pulse');
});
