(function (root, factory) {
  const renderer = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = renderer;
  } else {
    root.App2027Markdown = renderer;
  }
})(globalThis, function () {
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
  }

  function renderInline(value) {
    const placeholders = [];
    const stash = html => `\u0000${placeholders.push(html) - 1}\u0000`;
    let text = escapeHtml(value);

    text = text.replace(/`([^`\n]+)`/g, (_, code) => stash(`<code>${code}</code>`));
    text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+|mailto:[^)\s]+)\)/gi, (_, label, href) =>
      stash(`<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`));
    text = text.replace(/\*\*(.+?)\*\*|__(.+?)__/g, (_, a, b) => `<strong>${a || b}</strong>`);
    text = text.replace(/~~(.+?)~~/g, '<del>$1</del>');
    text = text.replace(/(^|[^\w*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    text = text.replace(/(^|[^\w_])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>');
    return text.replace(/\u0000(\d+)\u0000/g, (_, index) => placeholders[Number(index)]);
  }

  function parseTableRow(line) {
    return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim());
  }

  function isTableDelimiter(line) {
    const cells = parseTableRow(line);
    return cells.length > 1 && cells.every(cell => /^:?-{3,}:?$/.test(cell));
  }

  function normalizeHeader(header) {
    return header.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }

  function isWeeklySummary(headers) {
    const normalized = headers.map(normalizeHeader);
    return normalized[0] === 'categoria' && normalized.slice(1).some(header =>
      header === 'score' || header.includes('progreso') || header.includes('meta') ||
      header.includes('logro') || header.includes('actual') || header.includes('hecho'));
  }

  function weeklyScore(headers, cells) {
    const normalized = headers.map(normalizeHeader);
    const combinedIndex = normalized.findIndex(header =>
      header === 'score' || header === 'hecho/meta' || header.startsWith('progreso'));
    if (combinedIndex >= 0) return cells[combinedIndex] || '';

    const metaIndex = normalized.findIndex(header => header.includes('meta'));
    const actualIndex = normalized.findIndex(header =>
      header.includes('logro') || header.includes('actual') || header === 'hecho');
    if (metaIndex < 0 || actualIndex < 0) return '';

    const count = value => String(value || '').match(/\d+(?:[.,]\d+)?/)?.[0] || String(value || '').trim();
    return `${count(cells[actualIndex])}/${count(cells[metaIndex])}`;
  }

  function renderWeeklySummaryTable(headers, rows) {
    const bodyHtml = rows.map(row => {
      const cells = parseTableRow(row);
      return `<tr><td data-label="Categoría">${renderInline(cells[0] || '')}</td><td data-label="Score">${renderInline(weeklyScore(headers, cells))}</td></tr>`;
    }).join('');
    return `<div class="markdown-table-wrap summary-table"><table><thead><tr><th>Categoría</th><th>Score</th></tr></thead><tbody>${bodyHtml}</tbody></table></div>`;
  }

  function expandCollapsedTables(lines) {
    return lines.flatMap(line => {
      const firstPipe = line.indexOf('|');
      if (firstPipe === -1) return [line];
      const prefix = line.slice(0, firstPipe).trim();
      const table = line.slice(firstPipe);
      const boundaries = [...table.matchAll(/\|\s+\|/g)];
      if (boundaries.length < 2) return [line];

      const rows = [];
      let start = 0;
      boundaries.forEach(boundary => {
        rows.push(table.slice(start, boundary.index + 1).trim());
        start = boundary.index + boundary[0].length - 1;
      });
      rows.push(table.slice(start).trim());
      if (rows.length < 3 || !isTableDelimiter(rows[1]) ||
          parseTableRow(rows[0]).length !== parseTableRow(rows[1]).length) return [line];
      return [...(prefix ? [prefix] : []), ...rows];
    });
  }

  function renderTable(rows) {
    const headers = parseTableRow(rows[0]);
    if (isWeeklySummary(headers)) return renderWeeklySummaryTable(headers, rows.slice(1));
    const headerHtml = headers.map(cell => `<th>${renderInline(cell)}</th>`).join('');
    const bodyHtml = rows.slice(1).map(row => {
      const cells = parseTableRow(row);
      return `<tr>${headers.map((header, index) => `<td data-label="${escapeHtml(header)}">${renderInline(cells[index] || '')}</td>`).join('')}</tr>`;
    }).join('');
    return `<div class="markdown-table-wrap"><table><thead><tr>${headerHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></div>`;
  }

  function renderMarkdown(value) {
    const lines = expandCollapsedTables(String(value ?? '').replace(/\r\n?/g, '\n').split('\n'));
    const blocks = [];
    let paragraph = [];
    let listTag = '';
    let codeLines = null;

    const flushParagraph = () => {
      if (!paragraph.length) return;
      blocks.push(`<p>${renderInline(paragraph.map(line => line.trim()).join(' '))}</p>`);
      paragraph = [];
    };
    const closeList = () => {
      if (!listTag) return;
      blocks.push(`</${listTag}>`);
      listTag = '';
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (codeLines) {
        if (/^\s*```/.test(line)) {
          const fencedLines = codeLines.map(row => row.trim()).filter(Boolean);
          const isFencedTable = fencedLines.length >= 2 &&
            fencedLines[0].includes('|') &&
            isTableDelimiter(fencedLines[1]) &&
            fencedLines.slice(2).every(row => row.includes('|'));
          blocks.push(isFencedTable
            ? renderTable([fencedLines[0], ...fencedLines.slice(2)])
            : `<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
          codeLines = null;
        } else {
          codeLines.push(line);
        }
        continue;
      }
      if (/^\s*```/.test(line)) {
        flushParagraph();
        closeList();
        codeLines = [];
        continue;
      }
      if (i + 1 < lines.length && line.includes('|') && isTableDelimiter(lines[i + 1])) {
        flushParagraph();
        closeList();
        const rows = [line];
        i += 2;
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(lines[i++]);
        i--;
        blocks.push(renderTable(rows));
        continue;
      }

      const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
      if (heading) {
        flushParagraph();
        closeList();
        const level = heading[1].length;
        blocks.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
        continue;
      }
      if (/^\s{0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/.test(line)) {
        flushParagraph();
        closeList();
        blocks.push('<hr>');
        continue;
      }

      const listItem = line.match(/^\s{0,3}([-*+]|\d+[.)])\s+(.+)$/);
      if (listItem) {
        flushParagraph();
        const nextTag = /^\d/.test(listItem[1]) ? 'ol' : 'ul';
        if (listTag !== nextTag) {
          closeList();
          listTag = nextTag;
          blocks.push(`<${listTag}>`);
        }
        blocks.push(`<li>${renderInline(listItem[2])}</li>`);
        continue;
      }

      const quote = line.match(/^\s{0,3}>\s?(.*)$/);
      if (quote) {
        flushParagraph();
        closeList();
        blocks.push(`<blockquote><p>${renderInline(quote[1])}</p></blockquote>`);
        continue;
      }
      if (!line.trim()) {
        flushParagraph();
        closeList();
        continue;
      }
      closeList();
      paragraph.push(line);
    }

    if (codeLines) blocks.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
    flushParagraph();
    closeList();
    return blocks.join('');
  }

  return { renderMarkdown };
});
