import { h, iconEl } from './dom.js';

/** Zone de dépôt réutilisable (clic, clavier, glisser-déposer). */
export function createDropzone({ accept = '', multiple = true, title, subtitle, onFiles }) {
  const input = h('input', { type: 'file', accept, multiple, hidden: true });
  input.addEventListener('change', () => {
    const files = [...input.files];
    input.value = '';
    if (files.length) onFiles(files);
  });

  const zone = h('div', {
    class: 'dropzone',
    tabindex: '0',
    role: 'button',
    attrs: { 'aria-label': title },
  },
    h('div', { class: 'dz-icon', html: iconEl('upload').innerHTML }),
    h('div', { class: 'dz-title', text: title }),
    h('div', { class: 'dz-sub', text: subtitle || 'ou clique pour parcourir tes fichiers' }),
    input,
  );

  zone.addEventListener('click', (event) => {
    if (event.target !== input) input.click();
  });
  zone.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      input.click();
    }
  });

  let depth = 0;
  zone.addEventListener('dragenter', (event) => {
    event.preventDefault();
    depth += 1;
    zone.classList.add('over');
  });
  zone.addEventListener('dragover', (event) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });
  zone.addEventListener('dragleave', () => {
    depth = Math.max(0, depth - 1);
    if (!depth) zone.classList.remove('over');
  });
  zone.addEventListener('drop', (event) => {
    event.preventDefault();
    depth = 0;
    zone.classList.remove('over');
    const files = [...event.dataTransfer.files];
    if (files.length) onFiles(files);
  });

  return zone;
}

/** Barre de progression simple. */
export function createProgress(label = 'Traitement…') {
  const fill = h('i');
  const text = h('span', { text: label });
  const percent = h('span', { text: '0 %' });
  const root = h('div', { class: 'progress' },
    h('div', { class: 'progress-label' }, text, percent),
    h('div', { class: 'progress-bar' }, fill),
  );
  return {
    el: root,
    set(value, message) {
      const pct = Math.max(0, Math.min(100, Math.round(value)));
      fill.style.width = `${pct}%`;
      percent.textContent = `${pct} %`;
      if (message) text.textContent = message;
    },
    label(message) { text.textContent = message; },
  };
}

/** Ligne de fichier avec vignette optionnelle et actions. */
export function fileRow({ key, name, meta, thumb, actions, draggable = true }) {
  return h('div', { class: 'file-item', dataset: { key: String(key) }, draggable },
    h('span', { class: 'drag-handle', html: iconEl('grip', 16).innerHTML, attrs: { 'aria-hidden': 'true' } }),
    thumb || h('span', { class: 'file-thumb', html: iconEl('file', 18).innerHTML }),
    h('div', { class: 'file-meta' },
      h('span', { class: 'file-name', text: name, title: name }),
      meta ? h('span', { class: 'file-sub', text: meta }) : null,
    ),
    h('div', { class: 'file-actions' }, actions),
  );
}

export function miniButton(icon, title, onClick, extraClass = '') {
  return h('button', {
    type: 'button',
    class: `mini-btn ${extraClass}`.trim(),
    title,
    attrs: { 'aria-label': title },
    onclick: onClick,
    html: iconEl(icon, 14).innerHTML,
  });
}

export function hint(text, kind = '') {
  return h('div', { class: `hint ${kind}`.trim() },
    h('span', { class: 'ico', html: iconEl(kind === 'warn' ? 'alert' : 'info', 16).innerHTML }),
    h('span', { text }),
  );
}
