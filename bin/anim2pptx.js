#!/usr/bin/env node
// Command line entry: anim2pptx deck.html -o out.pptx
import { parseArgs } from 'node:util';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { convert, DEFAULTS } from '../src/convert.js';
import { formatSummary, warnings } from '../src/report.js';

const HELP = `anim2pptx - HTML slides with CSS animations -> .pptx with real PowerPoint animations

Usage:
  anim2pptx <deck.html> [-o out.pptx] [options]

Options:
  -o, --output <file>      output .pptx (default: <deck>.pptx)
  -s, --selector <css>     what one slide is (default: "${DEFAULTS.selector}")
      --width <px>         slide width in CSS px (default: ${DEFAULTS.width})
      --height <px>        slide height in CSS px (default: ${DEFAULTS.height})
      --notes <css>        elements inside a slide that hold speaker notes (default: "${DEFAULTS.notesSelector}", "" to keep them on the slide)
      --embed-fonts        embed web fonts into the .pptx (slower)
      --json               print the result as JSON instead of a table
  -v, --verbose            show notes for mapped animations too
  -h, --help               show this help
`;

async function main() {
  let args;
  try {
    args = parseArgs({
      allowPositionals: true,
      options: {
        output: { type: 'string', short: 'o' },
        selector: { type: 'string', short: 's' },
        width: { type: 'string' },
        height: { type: 'string' },
        notes: { type: 'string' },
        'embed-fonts': { type: 'boolean' },
        json: { type: 'boolean' },
        verbose: { type: 'boolean', short: 'v' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (err) {
    console.error(err.message + '\n\n' + HELP);
    process.exit(2);
  }
  const { values, positionals } = args;
  if (values.help || positionals.length === 0) {
    console.log(HELP);
    process.exit(values.help ? 0 : 2);
  }

  const input = positionals[0];
  if (!/^https?:\/\//.test(input) && !existsSync(input)) {
    console.error(`anim2pptx: file not found: ${input}`);
    process.exit(1);
  }
  const output = values.output || input.replace(/\.html?$/i, '') + '.pptx';
  const options = {
    selector: values.selector,
    width: values.width ? Number(values.width) : undefined,
    height: values.height ? Number(values.height) : undefined,
    notesSelector: values.notes,
    embedFonts: values['embed-fonts'],
  };
  for (const k of Object.keys(options)) if (options[k] === undefined) delete options[k];

  const result = await convert(input, output, options);

  if (values.json) {
    console.log(JSON.stringify(result.slides.map(({ index, id, rows }) => ({ index, id, rows })), null, 2));
  } else {
    console.log(formatSummary(result.slides, { verbose: values.verbose }));
    for (const w of warnings(result.slides)) console.warn(`warning: ${w}`);
    console.log(`\nWrote ${path.relative(process.cwd(), path.resolve(output)) || output}`);
  }
}

main().catch((err) => {
  console.error(`anim2pptx: ${err.message}`);
  process.exit(1);
});
