import {
  h, iconEl, toast, fail, downloadBlob, formatBytes, isPdf, baseName,
  parseRanges, rangesToIndices, zipBlob, uniqueName,
} from '../../core/dom.js';
import { createDropzone, createProgress, hint } from '../../core/ui.js';
import { openDocument, pageToBlob } from '../../core/pdf-render.js';

export default {
  id: 'to-images',
  name: 'PDF → Images',
  short: 'PDF → Images',
  icon: 'image',
  description: 'Convertit chaque page en image PNG ou JPEG, avec la résolution de ton choix.',

  render(root) {
    const state = { doc: null, bytes: null, name: '', count: 0, busy: false };

    const drop = createDropzone({
      accept: 'application/pdf,.pdf',
      multiple: false,
      title: 'Dépose un PDF à convertir',
      onFiles: load,
    });
    const dropPanel = h('div', { class: 'panel' }, drop);

    const title = h('h2');
    const stats = h('span', { class: 'stat' });
    const formatSelect = h('select', {},
      h('option', { value: 'image/png', text: 'PNG (sans perte)' }),
      h('option', { value: 'image/jpeg', text: 'JPEG (plus léger)' }),
    );
    const dpiSelect = h('select', {},
      h('option', { value: '96', text: '96 DPI — rapide' }),
      h('option', { value: '150', text: '150 DPI — bon compromis', selected: true }),
      h('option', { value: '300', text: '300 DPI — impression' }),
    );
    const qualityInput = h('input', { type: 'range', min: '50', max: '100', value: '90', step: '5' });
    const qualityLabel = h('span', { class: 'stat', text: 'Qualité 90 %' });
    const qualityField = h('div', { class: 'field', hidden: true },
      h('label', { text: 'Qualité JPEG' }), qualityInput, qualityLabel);

    const rangesInput = h('input', { type: 'text', placeholder: 'ex. 1-3, 5', spellcheck: false });
    const countLabel = h('span', { class: 'stat' });
    const progress = createProgress('Prêt');
    progress.el.hidden = true;

    const runLabel = h('span', { text: 'Convertir' });
    const runBtn = h('button', { type: 'button', class: 'btn primary', onclick: () => run() },
      iconEl('download', 16), runLabel);

    const panel = h('div', { class: 'panel', hidden: true },
      h('div', { class: 'panel-head' }, title, stats),
      h('div', { class: 'field-row' },
        h('div', { class: 'field' }, h('label', { text: 'Format' }), formatSelect),
        h('div', { class: 'field' }, h('label', { text: 'Résolution' }), dpiSelect),
        qualityField,
      ),
      h('div', { class: 'field-row', style: { marginTop: '14px' } },
        h('div', { class: 'field', style: { flex: '2 1 260px' } },
          h('label', { text: 'Pages à convertir' }), rangesInput,
          h('div', { class: 'chips', style: { marginTop: '2px' } },
            h('button', { type: 'button', class: 'chip', text: 'Toutes', onclick: () => { rangesInput.value = `1-${state.count}`; updateCount(); } }),
            h('button', { type: 'button', class: 'chip', text: '1-3', onclick: () => { rangesInput.value = `1-${Math.min(3, state.count)}`; updateCount(); } }),
          ),
        ),
        h('div', { class: 'field', style: { justifyContent: 'flex-end' } },
          h('label', { text: ' ' }), countLabel),
      ),
      h('div', { style: { marginTop: '16px', display: 'flex', gap: '10px', alignItems: 'center' } },
        runBtn,
        h('button', { type: 'button', class: 'btn ghost', onclick: () => reset() },
          iconEl('undo', 15), h('span', { text: 'Changer de fichier' })),
      ),
      h('div', { style: { marginTop: '16px' } }, progress.el),
    );

    root.append(dropPanel, panel,
      hint('Les images sont générées dans ton navigateur. Pour plusieurs pages, elles sont regroupées dans un fichier ZIP.'));

    formatSelect.addEventListener('change', () => {
      qualityField.hidden = formatSelect.value !== 'image/jpeg';
    });
    qualityInput.addEventListener('input', () => {
      qualityLabel.textContent = `Qualité ${qualityInput.value} %`;
    });
    rangesInput.addEventListener('input', updateCount);

    async function load(files) {
      const file = files.find(isPdf);
      if (!file) return toast('Ce fichier n’est pas un PDF.', 'error');
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const doc = await openDocument(bytes);
        state.doc = doc;
        state.bytes = bytes;
        state.name = file.name;
        state.count = doc.numPages;
        title.textContent = file.name;
        stats.textContent = `${doc.numPages} pages · ${formatBytes(file.size)}`;
        rangesInput.value = `1-${doc.numPages}`;
        dropPanel.hidden = true;
        panel.hidden = false;
        updateCount();
      } catch (err) {
        fail(err);
      }
    }

    function reset() {
      state.doc?.destroy?.();
      state.doc = null;
      state.bytes = null;
      state.name = '';
      state.count = 0;
      panel.hidden = true;
      dropPanel.hidden = false;
      progress.el.hidden = true;
    }

    function updateCount() {
      try {
        const indices = rangesToIndices(parseRanges(rangesInput.value, state.count));
        countLabel.textContent = `${indices.length} page${indices.length > 1 ? 's' : ''}`;
      } catch {
        countLabel.textContent = 'Plages invalides';
      }
    }

    async function run() {
      if (state.busy || !state.doc) return;
      let indices;
      try {
        indices = rangesToIndices(parseRanges(rangesInput.value, state.count));
      } catch (err) {
        return toast(err.message, 'error');
      }
      if (!indices.length) return toast('Sélectionne au moins une page.', 'error');

      const type = formatSelect.value;
      const scale = Number(dpiSelect.value) / 72;
      const quality = Number(qualityInput.value) / 100;
      const ext = type === 'image/png' ? 'png' : 'jpg';
      const base = baseName(state.name);

      state.busy = true;
      runBtn.disabled = true;
      runLabel.textContent = 'Conversion…';
      progress.el.hidden = false;
      progress.set(0, 'Conversion des pages…');

      try {
        const used = new Set();
        const entries = [];
        for (let i = 0; i < indices.length; i++) {
          const pageNumber = indices[i] + 1;
          const blob = await pageToBlob(state.doc, pageNumber, { scale, type, quality });
          const data = new Uint8Array(await blob.arrayBuffer());
          entries.push({
            name: uniqueName(`${base}-p${String(pageNumber).padStart(3, '0')}.${ext}`, used),
            data,
          });
          progress.set(((i + 1) / indices.length) * 100, `Page ${pageNumber} (${i + 1}/${indices.length})`);
          await new Promise((resolve) => setTimeout(resolve, 0));
        }

        if (entries.length === 1) {
          downloadBlob(new Blob([entries[0].data], { type }), entries[0].name);
          toast(`Image générée → ${entries[0].name}`, 'ok');
        } else {
          const zipName = `${base}-images.zip`;
          downloadBlob(zipBlob(entries), zipName);
          toast(`${entries.length} images générées → ${zipName}`, 'ok');
        }
      } catch (err) {
        fail(err);
      } finally {
        state.busy = false;
        runBtn.disabled = false;
        runLabel.textContent = 'Convertir';
      }
    }

    return () => { state.doc?.destroy?.(); };
  },
};
