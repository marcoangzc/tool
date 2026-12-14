import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTimingXml } from '../src/timing.js';
import { shapesByTag, setTiming, textShapeIds, renameShapes } from '../src/patch.js';

const count = (s, re) => (s.match(re) || []).length;

test('no effects -> empty string', () => {
  assert.equal(buildTimingXml([]), '');
});

test('every effect is With Previous and starts on slide arrival (no click)', () => {
  const xml = buildTimingXml([
    { spid: 3, effect: 'fade', delay: 0, duration: 600 },
    { spid: 4, effect: 'fly', direction: 'bottom', delay: 300, duration: 500 },
    { spid: 5, effect: 'zoom', delay: 900, duration: 400 },
    { spid: 6, effect: 'wipe', direction: 'left', delay: 200, duration: 1000 },
  ]);
  assert.equal(count(xml, /nodeType="withEffect"/g), 4);
  assert.equal(count(xml, /clickEffect/g), 0);
  assert.match(xml, /<p:cond evt="onBegin" delay="0"><p:tn val="2"\/><\/p:cond>/);
  assert.match(xml, /presetID="10" presetClass="entr" presetSubtype="0"/); // Fade
  assert.match(xml, /presetID="2" presetClass="entr" presetSubtype="4"/); // Fly In from bottom
  assert.match(xml, /presetID="53" presetClass="entr" presetSubtype="16"/); // Zoom
  assert.match(xml, /presetID="22" presetClass="entr" presetSubtype="8"/); // Wipe from left
  assert.match(xml, /filter="wipe\(right\)"/);
  assert.match(xml, /<p:cond delay="300"\/>/);
});

test('cTn ids are unique and increasing', () => {
  const xml = buildTimingXml([
    { spid: 3, effect: 'fade', delay: 0, duration: 600 },
    { spid: 4, effect: 'zoom', delay: 100, duration: 600 },
  ]);
  const ids = [...xml.matchAll(/<p:cTn id="(\d+)"/g)].map((m) => Number(m[1]));
  assert.deepEqual(ids, [...ids].sort((a, b) => a - b));
  assert.equal(new Set(ids).size, ids.length);
});

test('bldLst only lists text shapes when textShapeIds is given', () => {
  const xml = buildTimingXml(
    [
      { spid: 3, effect: 'fade', delay: 0, duration: 600 },
      { spid: 9, effect: 'fade', delay: 0, duration: 600 },
    ],
    { textShapeIds: new Set(['3']) }
  );
  assert.match(xml, /<p:bldP spid="3"/);
  assert.doesNotMatch(xml, /<p:bldP spid="9"/);
});

test('shapesByTag reads dom-to-pptx tag numbers back from dur=""', () => {
  const old =
    '<p:timing><p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="5" dur="90001"/><p:tgtEl><p:spTgt spid="7"/></p:tgtEl></p:cBhvr></p:animEffect>' +
    '<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="8" dur="90001"/><p:tgtEl><p:spTgt spid="8"/></p:tgtEl></p:cBhvr></p:animEffect>' +
    '<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="9" dur="90002"/><p:tgtEl><p:spTgt spid="9"/></p:tgtEl></p:cBhvr></p:animEffect></p:timing>';
  const map = shapesByTag(old);
  assert.deepEqual(map.get(90001), ['7', '8']);
  assert.deepEqual(map.get(90002), ['9']);
});

test('setTiming replaces an old timing or inserts before </p:sld>', () => {
  const sld = '<p:sld><p:cSld/><p:clrMapOvr/><p:timing>OLD</p:timing></p:sld>';
  assert.equal(setTiming(sld, '<p:timing>NEW</p:timing>'), '<p:sld><p:cSld/><p:clrMapOvr/><p:timing>NEW</p:timing></p:sld>');
  const noTiming = '<p:sld><p:cSld/><p:extLst><p:ext/></p:extLst></p:sld>';
  assert.equal(setTiming(noTiming, '<p:timing/>'), '<p:sld><p:cSld/><p:timing/><p:extLst><p:ext/></p:extLst></p:sld>');
});

test('textShapeIds and renameShapes', () => {
  const xml =
    '<p:sp><p:nvSpPr><p:cNvPr id="3" name="TextBox 3"/></p:nvSpPr></p:sp>' +
    '<p:pic><p:nvPicPr><p:cNvPr id="4" name="Picture 4"></p:cNvPr></p:nvPicPr></p:pic>';
  assert.deepEqual([...textShapeIds(xml)], ['3']);
  const renamed = renameShapes(xml, new Map([['3', 'rise: Hello & "you"']]));
  assert.match(renamed, /name="rise: Hello &amp; &quot;you&quot;"/);
  assert.match(renamed, /name="Picture 4"/);
});
