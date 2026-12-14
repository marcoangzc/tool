// Step 6: print what we found and what it became, as a plain-text table.

function pad(s, n) {
  s = String(s);
  return s.length > n ? s.slice(0, n - 1) + '…' : s.padEnd(n);
}

/**
 * @param {Array} slides  result.slides from convert()
 * @param {{verbose?: boolean}} [opts]
 * @returns {string}
 */
export function formatSummary(slides, opts = {}) {
  const lines = [];
  const cols = [
    ['#', 3],
    ['element', 30],
    ['animation', 12],
    ['delay', 6],
    ['dur', 6],
    ['PowerPoint effect', 34],
  ];
  const header = cols.map(([h, w]) => pad(h, w)).join(' ');
  let mapped = 0;
  let fallback = 0;
  let skipped = 0;

  for (const s of slides) {
    lines.push('');
    lines.push(`Slide ${s.index + 1}${s.id ? ` (${s.id})` : ''}: ${s.effects.length} effect(s)`);
    if (s.rows.length === 0) {
      lines.push('  (no CSS animations)');
      continue;
    }
    lines.push('  ' + header);
    s.rows.forEach((r, i) => {
      if (r.status === 'mapped') mapped++;
      else if (r.status === 'fallback') fallback++;
      else skipped++;
      const label = r.label + (opts.verbose || r.status !== 'mapped' ? (r.reason ? ` - ${r.reason}` : '') : '');
      lines.push(
        '  ' +
          [
            pad(i + 1, 3),
            pad(r.element, 30),
            pad(r.name, 12),
            pad(`${r.delay}`, 6),
            pad(`${r.duration}`, 6),
            label,
          ].join(' ')
      );
    });
  }
  lines.push('');
  lines.push(
    `Total: ${mapped + fallback + skipped} CSS animation(s): ${mapped} mapped, ${fallback} unsupported -> Fade fallback, ${skipped} skipped`
  );
  return lines.join('\n');
}

/** Warnings for animations we could not map exactly. */
export function warnings(slides) {
  const out = [];
  for (const s of slides) {
    for (const r of s.rows) {
      if (r.status === 'fallback') out.push(`slide ${s.index + 1}: "${r.name}" on ${r.element} is not supported (${r.reason}); used Fade`);
    }
  }
  return out;
}
