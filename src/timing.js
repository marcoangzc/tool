// Build the PowerPoint <p:timing> XML for one slide.
//
// PowerPoint keeps a slide's animations in <p:timing> inside ppt/slides/slideN.xml.
// The shape is always the same nest of boxes:
//
//   tmRoot
//     mainSeq                      (the "Animation Pane" list)
//       click group                (starts on slide arrival: evt="onBegin")
//         sub group (delay 0)
//           effect 1  "With Previous", delay = CSS animation-delay
//           effect 2  "With Previous", delay = ...
//
// Every effect is "With Previous" with its own delay, so all effects start
// automatically when the slide appears - exactly like the web page, where all
// CSS animations start on load and animation-delay staggers them.

const FLY_SUBTYPE = { top: 1, right: 2, bottom: 4, left: 8 };
const WIPE = {
  // side it comes FROM -> [presetSubtype, filter]; the filter names the direction it MOVES
  top: [1, 'wipe(down)'],
  right: [2, 'wipe(left)'],
  bottom: [4, 'wipe(up)'],
  left: [8, 'wipe(right)'],
};

/** Small id counter: PowerPoint wants every <p:cTn> id unique and increasing. */
function makeIds() {
  let next = 1;
  return () => next++;
}

const target = (spid) => `<p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl>`;

function setVisible(id, spid) {
  return (
    '<p:set><p:cBhvr>' +
    `<p:cTn id="${id()}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn>` +
    target(spid) +
    '<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst>' +
    '</p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set>'
  );
}

function animEffect(id, spid, dur, filter) {
  return (
    `<p:animEffect transition="in" filter="${filter}"><p:cBhvr>` +
    `<p:cTn id="${id()}" dur="${dur}"/>` +
    target(spid) +
    '</p:cBhvr></p:animEffect>'
  );
}

function val(v) {
  return typeof v === 'number' ? `<p:fltVal val="${v}"/>` : `<p:strVal val="${v}"/>`;
}

function animProp(id, spid, dur, attr, from, to) {
  return (
    '<p:anim calcMode="lin" valueType="num"><p:cBhvr additive="base">' +
    `<p:cTn id="${id()}" dur="${dur}" fill="hold"/>` +
    target(spid) +
    `<p:attrNameLst><p:attrName>${attr}</p:attrName></p:attrNameLst>` +
    '</p:cBhvr><p:tavLst>' +
    `<p:tav tm="0"><p:val>${val(from)}</p:val></p:tav>` +
    `<p:tav tm="100000"><p:val>${val(to)}</p:val></p:tav>` +
    '</p:tavLst></p:anim>'
  );
}

/**
 * The PowerPoint preset for one effect: preset id, subtype and the behaviours inside.
 * @returns {{presetID:number, presetSubtype:number, children:string}}
 */
export function effectPreset(ids, { spid, effect, direction, duration }) {
  const dur = Math.max(1, Math.round(duration));
  switch (effect) {
    case 'fly': {
      const dir = FLY_SUBTYPE[direction] ? direction : 'bottom';
      let x0 = '#ppt_x';
      let y0 = '#ppt_y';
      if (dir === 'bottom') y0 = '1+#ppt_h/2';
      if (dir === 'top') y0 = '0-#ppt_h/2';
      if (dir === 'left') x0 = '0-#ppt_w/2';
      if (dir === 'right') x0 = '1+#ppt_w/2';
      return {
        presetID: 2,
        presetSubtype: FLY_SUBTYPE[dir],
        children:
          setVisible(ids, spid) +
          animProp(ids, spid, dur, 'ppt_x', x0, '#ppt_x') +
          animProp(ids, spid, dur, 'ppt_y', y0, '#ppt_y'),
      };
    }
    case 'zoom':
      // PowerPoint "Zoom" (Object Center): grow width/height from 0 and fade in
      return {
        presetID: 53,
        presetSubtype: 16,
        children:
          setVisible(ids, spid) +
          animProp(ids, spid, dur, 'ppt_w', 0, '#ppt_w') +
          animProp(ids, spid, dur, 'ppt_h', 0, '#ppt_h') +
          animEffect(ids, spid, dur, 'fade'),
      };
    case 'wipe': {
      const [subtype, filter] = WIPE[direction] || WIPE.left;
      return {
        presetID: 22,
        presetSubtype: subtype,
        children: setVisible(ids, spid) + animEffect(ids, spid, dur, filter),
      };
    }
    case 'fade':
    default:
      return {
        presetID: 10,
        presetSubtype: 0,
        children: setVisible(ids, spid) + animEffect(ids, spid, dur, 'fade'),
      };
  }
}

/**
 * Build <p:timing> for one slide.
 *
 * @param {Array<{spid:string|number, effect:string, direction?:string, delay:number, duration:number}>} effects
 *   One entry per shape. Already in play order (sorted by delay).
 * @param {object} [opts]
 * @param {Set<string>} [opts.textShapeIds] shape ids that are <p:sp> (they get a <p:bldP> entry)
 * @returns {string} '' when there are no effects
 */
export function buildTimingXml(effects, opts = {}) {
  if (!effects || effects.length === 0) return '';
  const ids = makeIds();
  const rootId = ids();
  const seqId = ids();
  const groupId = ids();
  const subId = ids();

  let effectXml = '';
  for (const e of effects) {
    const parId = ids();
    const preset = effectPreset(ids, e);
    const delay = Math.max(0, Math.round(e.delay || 0));
    effectXml +=
      '<p:par>' +
      `<p:cTn id="${parId}" presetID="${preset.presetID}" presetClass="entr" presetSubtype="${preset.presetSubtype}" ` +
      'fill="hold" grpId="0" nodeType="withEffect">' +
      `<p:stCondLst><p:cond delay="${delay}"/></p:stCondLst>` +
      `<p:childTnLst>${preset.children}</p:childTnLst>` +
      '</p:cTn></p:par>';
  }

  const seen = new Set();
  let bld = '';
  for (const e of effects) {
    const key = String(e.spid);
    if (seen.has(key)) continue;
    seen.add(key);
    if (opts.textShapeIds && !opts.textShapeIds.has(key)) continue;
    bld += `<p:bldP spid="${key}" grpId="0" animBg="1"/>`;
  }

  return (
    '<p:timing><p:tnLst><p:par>' +
    `<p:cTn id="${rootId}" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>` +
    '<p:seq concurrent="1" nextAc="seek">' +
    `<p:cTn id="${seqId}" dur="indefinite" nodeType="mainSeq"><p:childTnLst>` +
    // the click group: "indefinite" = would wait for a click, but onBegin of the
    // main sequence starts it at once -> no click needed
    `<p:par><p:cTn id="${groupId}" fill="hold"><p:stCondLst>` +
    `<p:cond delay="indefinite"/><p:cond evt="onBegin" delay="0"><p:tn val="${seqId}"/></p:cond>` +
    '</p:stCondLst><p:childTnLst>' +
    `<p:par><p:cTn id="${subId}" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>` +
    effectXml +
    '</p:childTnLst></p:cTn></p:par>' +
    '</p:childTnLst></p:cTn></p:par>' +
    '</p:childTnLst></p:cTn>' +
    '<p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst>' +
    '<p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst>' +
    '</p:seq>' +
    '</p:childTnLst></p:cTn>' +
    '</p:par></p:tnLst>' +
    (bld ? `<p:bldLst>${bld}</p:bldLst>` : '') +
    '</p:timing>'
  );
}
