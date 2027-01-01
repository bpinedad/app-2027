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

  function renderMarkdown(value) {
    const lines = String(value ?? '').replace(/\r\n?/g, '\n').split('\n');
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

    lines.forEach(line => {
      if (codeLines) {
        if (/^\s*```/.test(line)) {
          blocks.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
          codeLines = null;
        } else {
          codeLines.push(line);
        }
        return;
      }
      if (/^\s*```/.test(line)) {
        flushParagraph();
        closeList();
        codeLines = [];
        return;
      }

      const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
      if (heading) {
        flushParagraph();
        closeList();
        const level = heading[1].length;
        blocks.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
        return;
      }
      if (/^\s{0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/.test(line)) {
        flushParagraph();
        closeList();
        blocks.push('<hr>');
        return;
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
        return;
      }

      const quote = line.match(/^\s{0,3}>\s?(.*)$/);
      if (quote) {
        flushParagraph();
        closeList();
        blocks.push(`<blockquote><p>${renderInline(quote[1])}</p></blockquote>`);
        return;
      }
      if (!line.trim()) {
        flushParagraph();
        closeList();
        return;
      }
      closeList();
      paragraph.push(line);
    });

    if (codeLines) blocks.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
    flushParagraph();
    closeList();
    return blocks.join('');
  }

  return { renderMarkdown };
});
