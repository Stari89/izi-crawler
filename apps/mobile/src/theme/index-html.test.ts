import { readFileSync } from 'fs';
import { join } from 'path';

import { colors } from './tokens';

const html = readFileSync(join(__dirname, '../../public/index.html'), 'utf8');

describe('public/index.html', () => {
  it('paints html and body with the background colour', () => {
    const rule = /html,\s*body\s*\{[^}]*\}/i.exec(html)?.[0] ?? '';
    expect(rule.toLowerCase()).toContain(`background-color: ${colors.background}`.toLowerCase());
  });

  it('keeps the root element', () => {
    expect(html).toContain('<div id="root">');
  });
});
