// Step 5c: open the .pptx made by dom-to-pptx and write our own <p:timing>.
//
// A .pptx is a zip file. Each slide is ppt/slides/slideN.xml.
// dom-to-pptx already wrote a <p:timing> for the elements we tagged, but it
// always starts with a click and only knows a few effects. We only use it to
// learn WHICH shape ids belong to WHICH element (the tag number we put in
// data-pptx-animation-duration comes back as dur="tag"), then replace it.

import JSZip from 'jszip';
import { buildTimingXml } from './timing.js';

/**
 * Read dom-to-pptx's timing XML and return Map(tag -> [spid, ...]).
 * Its fade-in effect looks like:
 *   <p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="5" dur="TAG"/>
 *   <p:tgtEl><p:spTgt spid="7"/></p:tgtEl>...
 */
export function shapesByTag(timingXml) {
  const map = new Map();
  if (!timingXml) return map;
  const re = /<p:animEffect\b[^>]*>\s*<p:cBhvr>\s*<p:cTn\b[^>]*?\bdur="(\d+)"[^>]*\/>\s*<p:tgtEl>\s*<p:spTgt spid="(\d+)"/g;
  let m;
  while ((m = re.exec(timingXml)) !== null) {
    const tag = Number(m[1]);
    const spid = m[2];
    if (!map.has(tag)) map.set(tag, []);
    if (!map.get(tag).includes(spid)) map.get(tag).push(spid);
  }
  return map;
}

/** Ids of <p:sp> shapes (shapes that can hold text) in a slide. Pictures are <p:pic>. */
export function textShapeIds(slideXml) {
  const ids = new Set();
  const re = /<p:sp>\s*<p:nvSpPr>\s*<p:cNvPr\b[^>]*?\bid="(\d+)"/g;
  let m;
  while ((m = re.exec(slideXml)) !== null) ids.add(m[1]);
  return ids;
}

function escapeAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Give animated shapes readable names ("rise: Research ..."), because shape
 * names are what PowerPoint's Animation Pane and Selection Pane show.
 * Also cleans up dom-to-pptx's internal "__z_3__dom_12__type_text" names if any are left.
 * @param {string} slideXml
 * @param {Map<string,string>} friendly spid -> name for animated shapes
 */
export function renameShapes(slideXml, friendly) {
  return slideXml.replace(/<p:cNvPr\b([^>]*?)\/?>/g, (full, attrs) => {
    const idMatch = attrs.match(/\bid="(\d+)"/);
    const nameMatch = attrs.match(/\bname="([^"]*)"/);
    if (!idMatch || !nameMatch) return full;
    const id = idMatch[1];
    if (!friendly.has(id) && !nameMatch[1].startsWith('__z_')) return full;
    const type = (nameMatch[1].match(/__type_([a-z]+)/) || [])[1] || 'shape';
    const nice = friendly.get(id) || `${type[0].toUpperCase()}${type.slice(1)} ${id}`;
    let out = full.replace(/\bname="[^"]*"/, `name="${escapeAttr(nice)}"`);
    out = out.replace(/\sdescr="__z_[^"]*"/, '');
    return out;
  });
}

/** Put the new timing XML into the slide: replace the old one, or add it before </p:sld>. */
export function setTiming(slideXml, timingXml) {
  const withoutOld = slideXml.replace(/<p:timing\b[\s\S]*?<\/p:timing>/, '');
  if (!timingXml) return withoutOld;
  // <p:timing> must come after <p:transition> and before the slide-level <p:extLst>.
  const tail = withoutOld.match(/(<p:extLst>(?:(?!<p:extLst>)[\s\S])*<\/p:extLst>\s*)?<\/p:sld>\s*$/);
  if (!tail) throw new Error('slide XML has no </p:sld>');
  return withoutOld.slice(0, tail.index) + timingXml + withoutOld.slice(tail.index);
}

/**
 * @param {Buffer|Uint8Array} pptxBuffer the file from dom-to-pptx
 * @param {Array<{effects:Array<{tag:number, effect:string, direction:string|null, delay:number, duration:number, name:string}>}>} slidePlans
 *        one entry per slide; effects already sorted in play order
 * @returns {Promise<{buffer:Buffer, slides:Array<{shapesFound:Map<number,number>, effectCount:number}>}>}
 */
export async function patchPptx(pptxBuffer, slidePlans) {
  const zip = await JSZip.loadAsync(pptxBuffer);
  const report = [];

  for (let i = 0; i < slidePlans.length; i++) {
    const path = `ppt/slides/slide${i + 1}.xml`;
    const file = zip.file(path);
    if (!file) {
      report.push({ shapesFound: new Map(), effectCount: 0, missing: true });
      continue;
    }
    let xml = await file.async('string');
    const oldTiming = (xml.match(/<p:timing\b[\s\S]*?<\/p:timing>/) || [''])[0];
    const byTag = shapesByTag(oldTiming);

    const effects = [];
    const shapesFound = new Map();
    const friendly = new Map();
    for (const plan of slidePlans[i].effects) {
      const spids = byTag.get(plan.tag) || [];
      shapesFound.set(plan.tag, spids.length);
      spids.forEach((spid, k) => {
        effects.push({ spid, effect: plan.effect, direction: plan.direction, delay: plan.delay, duration: plan.duration });
        friendly.set(spid, `${plan.name}${spids.length > 1 ? ` (${k + 1})` : ''}`);
      });
    }

    xml = renameShapes(xml, friendly);
    xml = setTiming(xml, buildTimingXml(effects, { textShapeIds: textShapeIds(xml) }));
    zip.file(path, xml);
    report.push({ shapesFound, effectCount: effects.length });
  }

  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return { buffer, slides: report };
}
