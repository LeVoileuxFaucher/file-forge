import {
  h, iconEl, toast, fail, downloadBlob, isPdf, baseName,
  makeSortable, timestamp,
} from '../../core/dom.js';
import { openDocument, pageToDataURL, pageViewport } from '../../core/pdf-render.js';
import { composePdf, pdfPageCount } from '../../core/pdf-engine.js';
import { createDropzone, hint, miniButton } from '../../core/ui.js';

const A4 = { width: 595.28, height: 841.89 };

export default {
  id: 'organize',
  name: 'Organiser les pages',
  short: 'Organiser',
  icon: 'organize',
  description: 'Supprime, réordonne, fais pivoter ou insère des pages (vierges ou issues d’un autre PDF).',

  render(root) {
    let uid = 0;
    const state = {
      name: '',
      pages: [],        // { uid, docId, src, rot } | { uid, blank:true, width, height, rot }
      selected: new Set(),
      docs: new Map(),  // docId -> { doc, bytes }
      history: [],
      future: [],
      busy: false,
      dragMoved: false,
    };

    const cache = new Map(); // `${docId}:${src}` -> dataURL
    const jobs = [];
    let pumping = false;
    let observer = null;

    /* ---------------- structure ---------------- */
    const drop = createDropzone({
      accept: 'application/pdf,.pdf',
      multiple: false,
      title: 'Dépose un PDF à organiser',
      onFiles: load,
    });
    const dropPanel = h('div', { class: 'panel' }, drop);

    const statLabel = h('span', { class: 'stat' });
    const undoBtn = tb('undo', 'Annuler (Ctrl+Z)', () => undo());
    const redoBtn = tb('redo', 'Rétablir (Ctrl+Shift+Z)', () => redo());
    const rotateBtn = tb('rotate', 'Pivoter', () => rotateSelected());
    const deleteBtn = tb('trash', 'Supprimer', () => deleteSelected());
    const blankBtn = tb('plus', 'Page vierge', () => insertBlank());
    const insertBtn = tb('layers', 'Insérer PDF', () => insertInput.click());
    const selectBtn = tb('check', 'Tout sélectionner', () => toggleSelectAll());
    const resetBtn = tb('file', 'Changer', () => reset());

    const insertInput = h('input', {
      type: 'file', accept: 'application/pdf,.pdf', hidden: true,
      onchange: () => {
        const file = insertInput.files[0];
        insertInput.value = '';
        if (file) insertPdf(file);
      },
    });

    const exportLabel = h('span', { text: 'Exporter le PDF' });
    const exportBtn = h('button', { type: 'button', class: 'btn primary', onclick: () => exportPdf() },
      iconEl('download', 16), exportLabel);

    const actionGroup = h('div', { class: 'tb-actions' },
      undoBtn, redoBtn,
      h('span', { class: 'divider' }),
      rotateBtn, deleteBtn, blankBtn, insertBtn,
      h('span', { class: 'divider' }),
      selectBtn, resetBtn,
    );

    const toolbar = h('div', { class: 'toolbar stack', hidden: true },
      h('div', { class: 'tb-top' }, statLabel, exportBtn),
      actionGroup,
      insertInput,
    );

    const grid = h('div', { class: 'page-grid' });
    const workspace = h('div', { hidden: true }, toolbar, grid);

    root.append(dropPanel, workspace,
      hint('Astuce : clique sur une page pour la sélectionner (Ctrl+clic pour plusieurs), glisse-la pour la déplacer, et utilise les boutons au survol pour la pivoter ou la supprimer.'),
    );

    /* ---------------- helpers UI ---------------- */
    function tb(icon, label, onClick, extraClass = '') {
      const labelEl = h('span', { text: label.replace(/\s*\(.*\)$/, '') });
      const button = h('button', {
        type: 'button', class: `btn ghost sm ${extraClass}`.trim(), title: label,
        onclick: onClick,
      }, iconEl(icon, 15), labelEl);
      button._label = labelEl;
      return button;
    }

    /* ---------------- chargement ---------------- */
    async function load(files) {
      const file = files.find(isPdf);
      if (!file) return toast('Ce fichier n’est pas un PDF.', 'error');
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const doc = await openDocument(bytes);
        state.docs.set('main', { doc, bytes });
        state.name = file.name;
        state.pages = Array.from({ length: doc.numPages }, (_, index) => ({
          uid: ++uid, docId: 'main', src: index, rot: 0,
        }));
        state.selected.clear();
        state.history = [];
        state.future = [];
        state.busy = false;

        dropPanel.hidden = true;
        toolbar.hidden = false;
        workspace.hidden = false;
        renderGrid();
        updateToolbar();
      } catch (err) {
        fail(err);
      }
    }

    function reset() {
      for (const { doc } of state.docs.values()) doc.destroy?.();
      state.docs.clear();
      state.pages = [];
      state.selected.clear();
      state.history = [];
      state.future = [];
      cache.clear();
      jobs.length = 0;
      observer?.disconnect();
      observer = null;
      workspace.hidden = true;
      dropPanel.hidden = false;
      grid.replaceChildren();
      toolbar.hidden = true;
    }

    /* ---------------- historique ---------------- */
    const snapshot = () => ({
      pages: state.pages.map((page) => ({ ...page })),
      selected: [...state.selected],
    });

    function pushHistory() {
      state.history.push(snapshot());
      if (state.history.length > 120) state.history.shift();
      state.future = [];
      updateToolbar();
    }

    function restore(snap) {
      state.pages = snap.pages.map((page) => ({ ...page }));
      state.selected = new Set(snap.selected.filter((id) => state.pages.some((p) => p.uid === id)));
      renderGrid();
      updateToolbar();
    }

    function undo() {
      if (!state.history.length) return;
      state.future.push(snapshot());
      restore(state.history.pop());
    }

    function redo() {
      if (!state.future.length) return;
      state.history.push(snapshot());
      restore(state.future.pop());
    }

    /* ---------------- rendu de la grille ---------------- */
    function renderGrid() {
      observer?.disconnect();
      observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          observer.unobserve(entry.target);
          const holder = entry.target;
          const { docId, src } = holder.dataset;
          const img = holder.querySelector('img');
          if (!img || !src) continue;
          requestThumb(docId, Number(src), (url) => {
            img.src = url;
            img.hidden = false;
            holder.querySelector('.placeholder')?.remove();
          });
        }
      }, { rootMargin: '700px 0px' });

      grid.replaceChildren(...state.pages.map((page, index) => buildCard(page, index)));
      updateToolbar();
    }

    function buildCard(page, index) {
      const isBlank = Boolean(page.blank);
      const holder = h('div', { class: 'page-thumb', dataset: { docId: page.docId || 'main', src: isBlank ? '' : String(page.src) } });
      const img = h('img', { alt: '', draggable: false, hidden: true });

      if (isBlank) {
        holder.append(h('div', {
          class: 'placeholder',
          style: { background: '#ffffff', animation: 'none' },
        }), h('span', {
          class: 'blank-tag', text: 'vierge',
          style: { position: 'absolute', color: '#2a2f3a', fontSize: '11px', fontFamily: 'var(--mono)' },
        }));
      } else {
        holder.append(img, h('div', { class: 'placeholder' }));
      }

      applyRotation(holder, img, page.rot);

      const tools = h('div', { class: 'page-tools' },
        miniButton('rotate', 'Pivoter', (event) => {
          event.stopPropagation();
          rotatePage(page);
        }),
        miniButton('trash', 'Supprimer', (event) => {
          event.stopPropagation();
          deletePages([page.uid]);
        }, 'danger'),
      );

      const card = h('figure', {
        class: 'page-card' + (state.selected.has(page.uid) ? ' selected' : ''),
        draggable: true,
        dataset: { uid: String(page.uid) },
        onclick: () => {
          if (state.dragMoved) { state.dragMoved = false; return; }
          if (state.selected.has(page.uid)) state.selected.delete(page.uid);
          else state.selected.add(page.uid);
          card.classList.toggle('selected', state.selected.has(page.uid));
          updateToolbar();
        },
      },
        h('span', { class: 'page-num', text: String(index + 1) }),
        holder,
        tools,
      );

      if (!isBlank) observer.observe(holder);
      return card;
    }

    function applyRotation(holder, img, rot) {
      const scale = rot % 180 === 0 ? 1 : 0.68;
      const transform = `rotate(${rot}deg) scale(${scale})`;
      if (img) img.style.transform = transform;
      holder.querySelector('.placeholder')?.style.setProperty('transform', transform);
      if (rot) {
        if (!holder.querySelector('.page-rot')) {
          holder.append(h('span', { class: 'page-rot', text: `${rot}°` }));
        } else {
          holder.querySelector('.page-rot').textContent = `${rot}°`;
        }
      } else {
        holder.querySelector('.page-rot')?.remove();
      }
    }

    /* ---------------- miniatures (file d'attente) ---------------- */
    function requestThumb(docId, src, apply) {
      const key = `${docId}:${src}`;
      if (cache.has(key)) return apply(cache.get(key));
      jobs.push({ docId, src, key, apply });
      pump();
    }

    async function pump() {
      if (pumping) return;
      pumping = true;
      while (jobs.length) {
        const job = jobs.shift();
        const entry = state.docs.get(job.docId);
        if (!entry) continue;
        try {
          const url = await pageToDataURL(entry.doc, job.src + 1, 200);
          cache.set(job.key, url);
          job.apply(url);
        } catch (err) {
          console.warn('Miniature impossible', job, err);
        }
      }
      pumping = false;
    }

    /* ---------------- actions ---------------- */
    function rotatePage(page) {
      pushHistory();
      page.rot = (page.rot + 90) % 360;
      const card = grid.querySelector(`[data-uid="${page.uid}"]`);
      if (card) {
        applyRotation(card.querySelector('.page-thumb'), card.querySelector('img'), page.rot);
      }
    }

    function rotateSelected() {
      if (!state.selected.size) return;
      pushHistory();
      for (const page of state.pages) {
        if (!state.selected.has(page.uid)) continue;
        page.rot = (page.rot + 90) % 360;
        const card = grid.querySelector(`[data-uid="${page.uid}"]`);
        if (card) applyRotation(card.querySelector('.page-thumb'), card.querySelector('img'), page.rot);
      }
    }

    function deletePages(uids) {
      if (!uids.length) return;
      pushHistory();
      const set = new Set(uids);
      state.pages = state.pages.filter((page) => !set.has(page.uid));
      for (const id of uids) state.selected.delete(id);
      if (!state.pages.length) {
        toast('Toutes les pages ont été supprimées : annule avec Ctrl+Z.', 'info');
      }
      renderGrid();
    }

    function deleteSelected() {
      if (!state.selected.size) return;
      deletePages([...state.selected]);
    }

    async function insertBlank() {
      pushHistory();
      let at = state.pages.length;
      const selectedIndices = state.pages
        .map((page, index) => (state.selected.has(page.uid) ? index : -1))
        .filter((index) => index >= 0);
      if (selectedIndices.length) at = Math.max(...selectedIndices) + 1;

      const ref = state.pages[at - 1] || state.pages[at];
      let size = A4;
      if (ref) {
        if (ref.blank) size = { width: ref.width, height: ref.height };
        else {
          try {
            const viewport = await pageViewport(state.docs.get(ref.docId).doc, ref.src + 1, 1);
            size = { width: viewport.width, height: viewport.height };
          } catch { /* garde A4 */ }
        }
      }
      state.pages.splice(at, 0, {
        uid: ++uid, blank: true, width: size.width, height: size.height, rot: 0,
      });
      renderGrid();
      grid.children[at]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    async function insertPdf(file) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const count = await pdfPageCount(bytes);
        const doc = await openDocument(bytes);
        const docId = `insert-${state.docs.size}`;
        state.docs.set(docId, { doc, bytes });

        let at = state.pages.length;
        const selectedIndices = state.pages
          .map((page, index) => (state.selected.has(page.uid) ? index : -1))
          .filter((index) => index >= 0);
        if (selectedIndices.length) at = Math.max(...selectedIndices) + 1;

        pushHistory();
        const added = Array.from({ length: count }, (_, index) => ({
          uid: ++uid, docId, src: index, rot: 0,
        }));
        state.pages.splice(at, 0, ...added);
        renderGrid();
        toast(`${count} page(s) de « ${file.name} » insérée(s).`, 'ok');
      } catch (err) {
        fail(err);
      }
    }

    function toggleSelectAll() {
      if (state.selected.size === state.pages.length) state.selected.clear();
      else state.selected = new Set(state.pages.map((page) => page.uid));
      for (const card of grid.children) {
        card.classList.toggle('selected', state.selected.has(Number(card.dataset.uid)));
      }
      updateToolbar();
    }

    function updateToolbar() {
      const total = state.pages.length;
      const selected = state.selected.size;
      statLabel.textContent = total
        ? `${total} page${total > 1 ? 's' : ''}${selected ? ` · ${selected} sélectionnée${selected > 1 ? 's' : ''}` : ''}`
        : 'Aucune page';
      undoBtn.disabled = state.history.length === 0;
      redoBtn.disabled = state.future.length === 0;
      rotateBtn.disabled = selected === 0;
      deleteBtn.disabled = selected === 0;
      exportBtn.disabled = total === 0;
      selectBtn._label.textContent =
        selected === total && total > 0 ? 'Tout désélectionner' : 'Tout sélectionner';
    }

    async function exportPdf() {
      if (state.busy || !state.pages.length) return;
      state.busy = true;
      exportBtn.disabled = true;
      exportLabel.textContent = 'Génération…';
      try {
        const items = state.pages.map((page) => {
          if (page.blank) {
            return { blank: true, width: page.width, height: page.height, rotation: page.rot };
          }
          const entry = state.docs.get(page.docId);
          return { bytes: entry.bytes, pageIndex: page.src, rotation: page.rot };
        });
        const bytes = await composePdf(items, { title: baseName(state.name) });
        const name = `${baseName(state.name) || `document-${timestamp()}`}-modifie.pdf`;
        downloadBlob(new Blob([bytes], { type: 'application/pdf' }), name);
        toast(`PDF exporté : ${state.pages.length} pages → ${name}`, 'ok');
      } catch (err) {
        fail(err);
      } finally {
        state.busy = false;
        exportBtn.disabled = false;
        exportLabel.textContent = 'Exporter le PDF';
      }
    }

    /* ---------------- glisser-déposer des pages ---------------- */
    makeSortable(grid, {
      selector: '.page-card',
      onReorder: (order) => {
        const byUid = new Map(state.pages.map((page) => [String(page.uid), page]));
        const next = order.map((key) => byUid.get(key)).filter(Boolean);
        if (next.length !== state.pages.length) return;
        pushHistory();
        state.pages = next;
        renumber();
      },
    });

    function renumber() {
      [...grid.children].forEach((card, index) => {
        const badge = card.querySelector('.page-num');
        if (badge) badge.textContent = String(index + 1);
      });
    }

    grid.addEventListener('dragstart', () => { state.dragMoved = true; });
    grid.addEventListener('dragend', () => { setTimeout(() => { state.dragMoved = false; }, 0); });

    /* ---------------- raccourcis clavier ---------------- */
    function onKeyDown(event) {
      const target = event.target;
      if (target instanceof HTMLElement && /input|textarea|select/i.test(target.tagName)) return;
      if (workspace.hidden) return;

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo(); else undo();
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        toggleSelectAll();
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        if (state.selected.size) {
          event.preventDefault();
          deleteSelected();
        }
      }
    }
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      observer?.disconnect();
      jobs.length = 0;
      for (const { doc } of state.docs.values()) doc.destroy?.();
      state.docs.clear();
    };
  },
};
