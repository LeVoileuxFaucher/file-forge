import { icon } from './icons.js';

/** Crée un élément DOM. h('div', { class:'x', onclick }, enfant, 'texte', [..]) */
export function h(tag, props = null, ...children) {
  const node = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value == null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'html') node.innerHTML = value;
      else if (key === 'text') node.textContent = value;
      else if (key === 'dataset') Object.assign(node.dataset, value);
      else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value);
      else if (key === 'attrs') for (const [a, v] of Object.entries(value)) node.setAttribute(a, v);
      else if (key.startsWith('on') && typeof value === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (key in node) node[key] = value;
      else node.setAttribute(key, value);
    }
  }
  append(node, children);
  return node;
}

function append(node, children) {
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

export function iconEl(name, size = 18) {
  const span = document.createElement('span');
  span.className = 'ico';
  span.innerHTML = icon(name, size);
  return span;
}

/* ---------- toasts ---------- */
export function toast(message, kind = 'info', ms = 4200) {
  const root = document.getElementById('toasts');
  if (!root) return;
  const name = kind === 'ok' ? 'check' : kind === 'error' ? 'alert' : 'info';
  const node = h('div', { class: `toast ${kind}` }, iconEl(name), h('div', { text: message }));
  root.append(node);
  const timer = setTimeout(() => {
    node.style.transition = 'opacity .25s, transform .25s';
    node.style.opacity = '0';
    node.style.transform = 'translateY(6px)';
    setTimeout(() => node.remove(), 260);
  }, ms);
  node.addEventListener('click', () => { clearTimeout(timer); node.remove(); });
}

export function fail(err) {
  console.error(err);
  const msg = err?.message || String(err) || 'Erreur inconnue';
  toast(msg, 'error', 6000);
}

/* ---------- fichiers ---------- */
export function formatBytes(bytes) {
  if (!bytes) return '0 o';
  const units = ['o', 'Ko', 'Mo', 'Go'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** i;
  return `${value.toFixed(i === 0 ? 0 : 1).replace('.', ',')} ${units[i]}`;
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename, style: { display: 'none' } });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function timestamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

export function baseName(name) {
  return name.replace(/\.[^.]+$/, '');
}

export function uniqueName(name, used) {
  if (!used.has(name)) { used.add(name); return name; }
  const m = name.match(/^(.*?)(\.[^.]+)$/);
  const stem = m ? m[1] : name;
  const ext = m ? m[2] : '';
  let i = 2;
  while (used.has(`${stem}-${i}${ext}`)) i++;
  const out = `${stem}-${i}${ext}`;
  used.add(out);
  return out;
}

export function isPdf(file) {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

export function isImage(file) {
  return /^image\//.test(file.type) || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name);
}

/* ---------- plages de pages : "1-3, 5, 8-" -> [[0,1,2],[4],[7..]] (0-based) ---------- */
export function parseRanges(input, pageCount) {
  const text = String(input || '').trim();
  if (!text) return [];
  const ranges = [];
  for (const chunk of text.split(/[,;]/)) {
    const part = chunk.trim();
    if (!part) continue;
    let m = part.match(/^(\d+)\s*-\s*(\d+)?$/);
    if (m) {
      const start = Math.max(1, parseInt(m[1], 10));
      const end = m[2] ? Math.min(pageCount, parseInt(m[2], 10)) : pageCount;
      if (end < start) throw new Error(`Plage invalide : « ${part} »`);
      ranges.push({ start, end });
      continue;
    }
    m = part.match(/^(\d+)$/);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n < 1 || n > pageCount) throw new Error(`Page ${n} hors du document (1-${pageCount})`);
      ranges.push({ start: n, end: n });
      continue;
    }
    throw new Error(`Format de plage invalide : « ${part} »`);
  }
  return ranges;
}

export function rangesToIndices(ranges) {
  const out = [];
  for (const { start, end } of ranges) for (let n = start; n <= end; n++) out.push(n - 1);
  return out;
}

/* ---------- zip ---------- */
export function zipBlob(entries) {
  const fflate = window.fflate;
  if (!fflate) throw new Error('Module ZIP indisponible');
  const files = {};
  for (const entry of entries) {
    files[entry.name] = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data);
  }
  const out = fflate.zipSync(files, { level: 0 });
  return new Blob([out], { type: 'application/zip' });
}

/* ---------- réordonnancement par glisser-déposer ---------- */
export function makeSortable(container, { selector, onReorder }) {
  let dragged = null;

  container.addEventListener('dragstart', (event) => {
    const item = event.target.closest(selector);
    if (!item || !container.contains(item)) return;
    dragged = item;
    item.classList.add('dragging');
    event.dataTransfer.effectAllowed = 'move';
    try { event.dataTransfer.setData('text/plain', 'drag'); } catch { /* ignore */ }
  });

  container.addEventListener('dragend', () => {
    if (dragged) dragged.classList.remove('dragging');
    dragged = null;
  });

  container.addEventListener('dragover', (event) => {
    if (!dragged) return;
    event.preventDefault();
    const target = nearestTarget(container, selector, dragged, event.clientX, event.clientY);
    if (!target) {
      container.append(dragged);
      return;
    }
    const rect = target.getBoundingClientRect();
    const dx = Math.abs(event.clientX - (rect.left + rect.width / 2)) / Math.max(rect.width, 1);
    const dy = Math.abs(event.clientY - (rect.top + rect.height / 2)) / Math.max(rect.height, 1);
    const before = dx > dy
      ? event.clientX < rect.left + rect.width / 2
      : event.clientY < rect.top + rect.height / 2;
    container.insertBefore(dragged, before ? target : target.nextSibling);
  });

  container.addEventListener('drop', (event) => {
    if (!dragged) return;
    event.preventDefault();
    const order = [...container.querySelectorAll(selector)].map((node) => node.dataset.key);
    onReorder(order);
  });
}

function nearestTarget(container, selector, dragged, x, y) {
  let best = null;
  let bestDist = Infinity;
  for (const node of container.querySelectorAll(selector)) {
    if (node === dragged) continue;
    const rect = node.getBoundingClientRect();
    const dx = x - (rect.left + rect.width / 2);
    const dy = y - (rect.top + rect.height / 2);
    const dist = dx * dx + dy * dy;
    if (dist < bestDist) { bestDist = dist; best = node; }
  }
  return best;
}
