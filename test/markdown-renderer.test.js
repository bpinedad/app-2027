const assert = require('node:assert/strict');
const test = require('node:test');
const { renderMarkdown } = require('../markdown-renderer.js');

test('renders common assistant Markdown blocks and inline formatting', () => {
  const html = renderMarkdown([
    '## Resumen',
    '',
    '**Listo** y *bien*.',
    '',
    '- Una tarea',
    '- `npm test`',
    '',
    '1. Primero',
    '2. Segundo'
  ].join('\n'));

  assert.match(html, /<h2>Resumen<\/h2>/);
  assert.match(html, /<strong>Listo<\/strong> y <em>bien<\/em>/);
  assert.match(html, /<ul><li>Una tarea<\/li><li><code>npm test<\/code><\/li><\/ul>/);
  assert.match(html, /<ol><li>Primero<\/li><li>Segundo<\/li><\/ol>/);
});

test('renders safe links and fenced code while escaping raw HTML', () => {
  const html = renderMarkdown([
    '[Docs](https://example.com/?a=1&b=2)',
    '',
    '```html',
    '<img src=x onerror=alert(1)>',
    '```',
    '',
    '<script>alert(1)</script>',
    '[bad](javascript:alert(1))'
  ].join('\n'));

  assert.match(html, /href="https:\/\/example\.com\/\?a=1&amp;b=2"/);
  assert.match(html, /<pre><code>&lt;img src=x onerror=alert\(1\)&gt;<\/code><\/pre>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>|<img|href="javascript:/i);
  assert.match(html, /\[bad\]\(javascript:alert\(1\)\)/);
});

test('renders a Markdown table even when the model wraps it in a code fence', () => {
  const html = renderMarkdown('```markdown\n| Categoría | Hecho/meta |\n|---|---|\n| Dieta | 0/3 |\n```');

  assert.match(html, /class="markdown-table-wrap summary-table"/);
  assert.match(html, /<td data-label="Categoría">Dieta<\/td><td data-label="Score">0\/3<\/td>/);
  assert.equal((html.match(/<tr>/g) || []).length, 2);
  assert.doesNotMatch(html, /<td[^>]*>---<\/td>/);
  assert.doesNotMatch(html, /<pre>/);
});

test('compacts the original weekly summary into one row per category and score', () => {
  const compact = 'Resumen semanal\n| Categoría | Meta semanal | Logro actual | % completado | |-----------|--------------|--------------|--------------| | Dieta | 5 registros | 0 | 0 % | | Ejercicio | 5 sesiones | 0 | 0 % |';
  const html = renderMarkdown(compact);

  assert.match(html, /<p>Resumen semanal<\/p>/);
  assert.match(html, /class="markdown-table-wrap summary-table"/);
  assert.match(html, /<th>Categoría<\/th><th>Score<\/th>/);
  assert.match(html, /<td data-label="Categoría">Dieta<\/td><td data-label="Score">0\/5<\/td>/);
  assert.match(html, /<td data-label="Categoría">Ejercicio<\/td>/);
  assert.equal((html.match(/<tr>/g) || []).length, 3);
});

test('keeps a compact weekly summary as one two-column table on mobile', () => {
  const html = renderMarkdown('| Categoría | Hecho/meta |\n|---|---|\n| Dieta | 0/3 |\n| Ejercicio | 2/5 |');

  assert.match(html, /class="markdown-table-wrap summary-table"/);
  assert.match(html, /<th>Categoría<\/th><th>Score<\/th>/);
  assert.match(html, /<td data-label="Categoría">Dieta<\/td><td data-label="Score">0\/3<\/td>/);
  assert.equal((html.match(/<tr>/g) || []).length, 3);
});
