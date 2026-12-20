import {
  h, iconEl, toast, fail, downloadBlob, formatBytes, baseName,
} from '../../core/dom.js';
import { createDropzone, createProgress, hint } from '../../core/ui.js';
import { watchJob, triggerDownload } from '../../core/jobs.js';

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function inlineMarkdown(text) {
  const codeSpans = [];
  let value = escapeHtml(text);
  value = value.replace(/`([^`]+)`/g, (_, code) => {
    const idx = codeSpans.push(code) - 1;
    return `\u0000CODE${idx}\u0000`;
  });
  value = value.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g,
    (_, alt, url, title) => `<img src="${url}" alt="${alt}"${title ? ` title="${title}"` : ''}>`);
  value = value.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g,
    (_, label, url, title) => `<a href="${url}"${title ? ` title="${title}"` : ''}>${label}</a>`);
  value = value.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  value = value.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
  value = value.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  value = value.replace(/(^|[^_])_([^_\n]+)_/g, '$1<em>$2</em>');
  value = value.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  value = value.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => `<code>${codeSpans[Number(idx)]}</code>`);
  return value;
}

function splitTableRow(line) {
  let value = line.trim();
  if (value.startsWith('|')) value = value.slice(1);
  if (value.endsWith('|')) value = value.slice(0, -1);
  return value.split('|').map((cell) => cell.trim());
}

function markdownToHtml(markdown) {
  const lines = String(markdown).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;

  const isTableSeparator = (line) => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    const fence = line.match(/^\s*```\s*([\w-]*)\s*$/);
    if (fence) {
      const lang = fence[1];
      const code = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        code.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      const cls = lang ? ` class="language-${escapeHtml(lang)}"` : '';
      out.push(`<pre><code${cls}>${escapeHtml(code.join('\n'))}</code></pre>`);
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (heading) {
      const level = heading[1].length;
      out.push(`<h${level}>${inlineMarkdown(heading[2])}</h${level}>`);
      i += 1;
      continue;
    }

    if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      out.push('<hr>');
      i += 1;
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      const head = `<tr>${headers.map((cell) => `<th>${inlineMarkdown(cell)}</th>`).join('')}</tr>`;
      const body = rows.map((row) => `<tr>${row.map((cell) => `<td>${inlineMarkdown(cell)}</td>`).join('')}</tr>`).join('');
      out.push(`<table><thead>${head}</thead><tbody>${body}</tbody></table>`);
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quote = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quote.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      out.push(`<blockquote>${markdownToHtml(quote.join('\n'))}</blockquote>`);
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, ''));
        i += 1;
      }
      out.push(`<ul>${items.map((item) => `<li>${inlineMarkdown(item)}</li>`).join('')}</ul>`);
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ''));
        i += 1;
      }
      out.push(`<ol>${items.map((item) => `<li>${inlineMarkdown(item)}</li>`).join('')}</ol>`);
      continue;
    }

    const paragraph = [line];
    i += 1;
    while (i < lines.length && lines[i].trim()
      && !/^(#{1,6})\s+/.test(lines[i])
      && !/^\s*```/.test(lines[i])
      && !/^\s*>\s?/.test(lines[i])
      && !/^\s*[-*+]\s+/.test(lines[i])
      && !/^\s*\d+[.)]\s+/.test(lines[i])
      && !/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(lines[i])
    ) {
      paragraph.push(lines[i]);
      i += 1;
    }
    out.push(`<p>${paragraph.map((part) => inlineMarkdown(part)).join('<br>')}</p>`);
  }

  return out.join('\n');
}

function htmlDocument(body) {
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Document converti</title>
<style>
  body { max-width: 820px; margin: 40px auto; padding: 0 20px; font-family: system-ui, sans-serif; line-height: 1.6; color: #1f2937; }
  h1,h2,h3,h4 { color: #1e3a8a; line-height: 1.25; }
  code { background: #f3f4f6; padding: 2px 5px; border-radius: 4px; font-family: monospace; }
  pre { background: #f3f4f6; padding: 14px; border-radius: 8px; overflow: auto; }
  pre code { background: none; padding: 0; }
  blockquote { border-left: 4px solid #93c5fd; margin-left: 0; padding-left: 14px; color: #374151; background: #eff6ff; padding-top: 6px; padding-bottom: 6px; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 9px; text-align: left; }
  th { background: #eff6ff; }
  img { max-width: 100%; }
</style>
</head>
<body>
${body}
</body>
</html>
`;
}

function htmlToMarkdown(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');

  function childrenToMd(node) {
    return [...node.childNodes].map(nodeToMd).join('');
  }

  function wrapInline(text, marker) {
    const trimmed = text.trim();
    if (!trimmed) return text;
    return `${marker}${trimmed}${marker}`;
  }

  function nodeToMd(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.nodeValue.replace(/\s+/g, ' ');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const tag = node.tagName.toLowerCase();
    const inner = childrenToMd(node);

    if (/^h[1-6]$/.test(tag)) {
      return `\n\n${'#'.repeat(Number(tag[1]))} ${inner.trim()}\n\n`;
    }
    if (tag === 'p') return `\n\n${inner.trim()}\n\n`;
    if (tag === 'br') return '  \n';
    if (tag === 'hr') return '\n\n---\n\n';
    if (tag === 'strong' || tag === 'b') return wrapInline(inner, '**');
    if (tag === 'em' || tag === 'i') return wrapInline(inner, '*');
    if (tag === 'del' || tag === 's' || tag === 'strike') return wrapInline(inner, '~~');
    if (tag === 'code') return `\`${node.textContent.replace(/\s+/g, ' ').trim()}\``;
    if (tag === 'pre') return `\n\n\`\`\`\n${node.textContent.trim()}\n\`\`\`\n\n`;
    if (tag === 'blockquote') {
      const quoted = childrenToMd(node).trim().split('\n').map((line) => `> ${line}`).join('\n');
      return `\n\n${quoted}\n\n`;
    }
    if (tag === 'a') {
      const href = node.getAttribute('href') || '';
      const label = inner.trim() || href;
      return href ? `[${label}](${href})` : label;
    }
    if (tag === 'img') {
      const alt = node.getAttribute('alt') || '';
      const src = node.getAttribute('src') || '';
      return `![${alt}](${src})`;
    }
    if (tag === 'ul' || tag === 'ol') {
      const items = [...node.children].filter((child) => child.tagName.toLowerCase() === 'li');
      const lines = items.map((li, index) => {
        const content = childrenToMd(li).trim().replace(/\n+/g, '\n  ');
        return tag === 'ol' ? `${index + 1}. ${content}` : `- ${content}`;
      });
      return `\n\n${lines.join('\n')}\n\n`;
    }
    if (tag === 'table') {
      const rows = [...node.querySelectorAll('tr')].map((tr) =>
        [...tr.children].map((cell) => cell.textContent.replace(/\s+/g, ' ').trim()));
      if (!rows.length) return '';
      const width = Math.max(...rows.map((row) => row.length));
      const pad = (row) => [...row, ...Array(width - row.length).fill('')];
      const header = pad(rows[0]);
      const separator = header.map(() => '---');
      const body = rows.slice(1).map(pad);
      const renderRow = (row) => `| ${row.join(' | ')} |`;
      return `\n\n${[renderRow(header), renderRow(separator), ...body.map(renderRow)].join('\n')}\n\n`;
    }
    return inner;
  }

  const markdown = childrenToMd(doc.body)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return markdown ? `${markdown}\n` : '';
}

async function startPdfJob(html, name) {
  const response = await fetch('/api/docs/html-to-pdf', {
    method: 'POST',
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'X-File-Name': encodeURIComponent(name),
    },
    body: html,
  });
  const job = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(job.error || `Erreur serveur (${response.status})`);
  return job;
}

export default {
  id: 'markdown',
  name: 'Markdown & HTML',
  short: 'Markdown',
  icon: 'file',
  description: 'Convertit Markdown en HTML ou PDF, et HTML en Markdown ou PDF.',

  render(root) {
    let busy = false;
    let stopWatch = null;
    let destroyed = false;
    let loadedName = '';

    const drop = createDropzone({
      accept: '.md,.markdown,.html,.htm,text/markdown,text/html',
      multiple: false,
      title: 'Dépose un fichier Markdown ou HTML ici',
      subtitle: 'ou clique pour le charger — tu peux aussi écrire directement ci-dessous',
      onFiles: (files) => loadFile(files[0]),
    });
    const dropPanel = h('div', { class: 'panel' }, drop);

    const fileMeta = h('span', { class: 'stat', text: 'Aucun fichier chargé' });
    const sourceSelect = h('select', {},
      h('option', { value: 'markdown', text: 'Markdown' }),
      h('option', { value: 'html', text: 'HTML' }),
    );
    const destSelect = h('select', {});
    const textArea = h('textarea', {
      class: 'md-input',
      spellcheck: false,
      placeholder: '# Mon document\n\nÉcris du **Markdown** ou colle du HTML ici…',
    });
    textArea.value = '# Mon document\n\nÉcris du **Markdown** ou colle du HTML ici…';

    const runLabel = h('span', { text: 'Convertir' });
    const runBtn = h('button', {
      type: 'button', class: 'btn primary',
      onclick: () => run(),
    }, iconEl('download', 16), runLabel);

    const editorPanel = h('div', { class: 'panel' },
      h('div', { class: 'panel-head' },
        h('h2', { text: 'Contenu' }),
        fileMeta,
      ),
      h('div', { class: 'field-row', style: { marginBottom: '12px' } },
        h('div', { class: 'field' }, h('label', { text: 'Source' }), sourceSelect),
        h('div', { class: 'field' }, h('label', { text: 'Destination' }), destSelect),
      ),
      h('div', { class: 'field' }, h('label', { text: 'Texte à convertir' }), textArea),
      h('div', { style: { marginTop: '14px' } }, runBtn),
    );

    const progress = createProgress('Préparation…');
    const logPre = h('pre', { class: 'media-log', hidden: true });
    const statusPanel = h('div', { class: 'panel media-status', hidden: true }, progress.el, logPre);

    const resultList = h('div', { class: 'file-list' });
    const resultPanel = h('div', { class: 'panel', hidden: true },
      h('div', { class: 'panel-head' }, h('h2', { text: 'Fichier généré' })),
      resultList,
    );

    root.append(dropPanel, editorPanel,
      hint('Markdown → HTML/PDF et HTML → Markdown sont exécutés localement. Le PDF est généré par le serveur File Forge.'),
      statusPanel, resultPanel);

    function updateDestinations(preferred) {
      const isMarkdown = sourceSelect.value === 'markdown';
      destSelect.replaceChildren(
        h('option', { value: isMarkdown ? 'html' : 'markdown', text: isMarkdown ? 'HTML (.html)' : 'Markdown (.md)' }),
        h('option', { value: 'pdf', text: 'PDF (.pdf)' }),
      );
      if (preferred && [...destSelect.options].some((opt) => opt.value === preferred)) {
        destSelect.value = preferred;
      }
    }
    updateDestinations();

    sourceSelect.addEventListener('change', () => updateDestinations());

    async function loadFile(file) {
      if (!file) return;
      try {
        textArea.value = await file.text();
        loadedName = file.name;
        const isHtml = /\.(html?|htm)$/i.test(file.name);
        sourceSelect.value = isHtml ? 'html' : 'markdown';
        updateDestinations();
        fileMeta.textContent = `${file.name} · ${formatBytes(file.size)}`;
        toast(`Fichier chargé : ${file.name}`, 'ok');
      } catch (err) {
        fail(err);
      }
    }

    function setBusy(value) {
      busy = value;
      runBtn.disabled = value;
      sourceSelect.disabled = value;
      destSelect.disabled = value;
      textArea.disabled = value;
      runLabel.textContent = value ? 'Conversion…' : 'Convertir';
    }

    function renderJob(job) {
      progress.set(Number(job.progress) || 0, job.message || 'Génération du PDF…');
      if (Array.isArray(job.log) && job.log.length) {
        logPre.hidden = false;
        logPre.textContent = job.log.join('\n');
        logPre.scrollTop = logPre.scrollHeight;
      }
    }

    function renderResult(files) {
      resultList.replaceChildren(...files.map((entry) => {
        const link = h('a', {
          class: 'btn sm',
          href: `${entry.url}?download=1`,
          download: entry.name,
        }, iconEl('download', 14), h('span', { text: 'Télécharger' }));
        return h('div', { class: 'file-item' },
          h('span', { class: 'file-thumb', html: iconEl('file', 18).innerHTML }),
          h('div', { class: 'file-meta' },
            h('span', { class: 'file-name', text: entry.name, title: entry.name }),
            h('span', { class: 'file-sub', text: formatBytes(entry.size) }),
          ),
          h('div', { class: 'file-actions' }, link),
        );
      }));
      resultPanel.hidden = files.length === 0;
    }

    async function run() {
      if (busy) return;
      const source = sourceSelect.value;
      const dest = destSelect.value;
      const text = textArea.value;
      if (!text.trim()) {
        toast('Le contenu est vide.', 'info');
        return;
      }
      const base = loadedName ? baseName(loadedName) : 'document';

      if (dest !== 'pdf') {
        try {
          let output;
          let filename;
          let mime;
          if (source === 'markdown' && dest === 'html') {
            output = htmlDocument(markdownToHtml(text));
            filename = `${base}.html`;
            mime = 'text/html;charset=utf-8';
          } else if (source === 'html' && dest === 'markdown') {
            output = htmlToMarkdown(text);
            filename = `${base}.md`;
            mime = 'text/markdown;charset=utf-8';
          } else {
            toast('Cette conversion n’est pas nécessaire.', 'info');
            return;
          }
          downloadBlob(new Blob([output], { type: mime }), filename);
          toast(`Fichier généré : ${filename}`, 'ok');
        } catch (err) {
          fail(err);
        }
        return;
      }

      setBusy(true);
      resultPanel.hidden = true;
      resultList.replaceChildren();
      logPre.hidden = true;
      statusPanel.hidden = false;
      progress.set(0, 'Envoi du contenu…');
      try {
        const html = source === 'markdown' ? markdownToHtml(text) : text;
        const job = await startPdfJob(html, `${base}.html`);
        if (destroyed) return;
        renderJob(job);
        stopWatch = watchJob(job.id, {
          onUpdate: renderJob,
          onDone: (finished) => {
            setBusy(false);
            statusPanel.hidden = true;
            const files = finished.files || [];
            renderResult(files);
            toast('PDF généré !', 'ok');
            if (files.length === 1) triggerDownload(files[0]);
          },
          onError: (err) => {
            setBusy(false);
            progress.set(0, err.message || 'La génération du PDF a échoué.');
            toast(err.message || 'La génération du PDF a échoué.', 'error', 6000);
          },
        });
      } catch (err) {
        setBusy(false);
        statusPanel.hidden = true;
        fail(err);
      }
    }

    return () => {
      destroyed = true;
      if (stopWatch) stopWatch();
    };
  },
};
