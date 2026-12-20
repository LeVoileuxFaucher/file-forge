import {
  h, iconEl, toast, fail, downloadBlob, formatBytes, isImage, timestamp,
  makeSortable,
} from '../../core/dom.js';
import { createDropzone, fileRow, miniButton, hint } from '../../core/ui.js';
import { imagesToPdf } from '../../core/pdf-engine.js';

const MM = 2.83465; // 1 mm en points

export default {
  id: 'from-images',
  name: 'Images → PDF',
  short: 'Images → PDF',
  icon: 'images',
  description: 'Assemble un lot d’images (PNG, JPEG, WebP…) en un seul PDF, dans l’ordre voulu.',

  render(root) {
    const state = { files: [], busy: false, urls: [] };

    const drop = createDropzone({
      accept: 'image/*',
      multiple: true,
      title: 'Dépose tes images ici',
      subtitle: 'PNG, JPEG, WebP, GIF, BMP… — plusieurs fichiers acceptés',
      onFiles: addFiles,
    });
    const dropPanel = h('div', { class: 'panel' }, drop);

    const list = h('div', { class: 'file-list' });
    const listPanel = h('div', { class: 'panel', hidden: true },
      h('div', { class: 'panel-head' },
        h('h2', { text: 'Images du PDF' }),
        h('button', { type: 'button', class: 'btn ghost sm', onclick: () => clearAll() },
          iconEl('trash', 14), h('span', { text: 'Vider' })),
      ),
      list,
    );

    const sizeSelect = h('select', {},
      h('option', { value: 'a4', text: 'A4 (21 × 29,7 cm)' }),
      h('option', { value: 'letter', text: 'Letter (US)' }),
      h('option', { value: 'fit', text: 'Page ajustée à l’image' }),
    );
    const orientationSelect = h('select', {},
      h('option', { value: 'auto', text: 'Automatique' }),
      h('option', { value: 'portrait', text: 'Portrait' }),
      h('option', { value: 'landscape', text: 'Paysage' }),
    );
    const marginSelect = h('select', {},
      h('option', { value: '0', text: 'Aucune' }),
      h('option', { value: '10', text: '10 mm' }),
      h('option', { value: '20', text: '20 mm' }),
    );
    const nameInput = h('input', { type: 'text', placeholder: 'images', spellcheck: false });
    const summary = h('span', { class: 'stat' });

    const buildLabel = h('span', { text: 'Créer le PDF' });
    const buildBtn = h('button', { type: 'button', class: 'btn primary', onclick: () => run() },
      iconEl('download', 16), buildLabel);

    const optionsPanel = h('div', { class: 'panel', hidden: true },
      h('div', { class: 'panel-head' }, h('h2', { text: 'Mise en page' }), summary),
      h('div', { class: 'field-row' },
        h('div', { class: 'field' }, h('label', { text: 'Taille de page' }), sizeSelect),
        h('div', { class: 'field' }, h('label', { text: 'Orientation' }), orientationSelect),
        h('div', { class: 'field' }, h('label', { text: 'Marges' }), marginSelect),
        h('div', { class: 'field', style: { flex: '1 1 200px' } }, h('label', { text: 'Nom du fichier' }), nameInput),
      ),
      h('div', { style: { marginTop: '16px' } }, buildBtn),
    );

    root.append(dropPanel, listPanel, optionsPanel,
      hint('L’ordre des images correspond à l’ordre des pages. Glisse les lignes pour réorganiser.'));

    makeSortable(list, {
      selector: '.file-item',
      onReorder: (order) => {
        const byKey = new Map(state.files.map((file) => [String(file.key), file]));
        state.files = order.map((key) => byKey.get(key)).filter(Boolean);
        updateSummary();
      },
    });

    async function addFiles(files) {
      const images = files.filter(isImage);
      if (images.length !== files.length) {
        toast('Certains fichiers ignorés : ce ne sont pas des images.', 'info');
      }
      for (const file of images) {
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          const url = URL.createObjectURL(file);
          state.urls.push(url);
          state.files.push({ key: crypto.randomUUID(), file, bytes, type: file.type, url });
        } catch (err) {
          fail(err);
        }
      }
      refresh();
    }

    function refresh() {
      listPanel.hidden = state.files.length === 0;
      optionsPanel.hidden = state.files.length === 0;
      drop.classList.toggle('compact', state.files.length > 0);
      list.replaceChildren(...state.files.map((item) => fileRow({
        key: item.key,
        name: item.file.name,
        meta: formatBytes(item.file.size),
        thumb: h('img', { class: 'file-thumb', src: item.url, alt: '' }),
        actions: miniButton('trash', 'Retirer', () => {
          state.files = state.files.filter((entry) => entry !== item);
          URL.revokeObjectURL(item.url);
          refresh();
        }, 'danger'),
      })));
      if (!nameInput.value) nameInput.value = 'images';
      updateSummary();
    }

    function updateSummary() {
      const total = state.files.reduce((sum, item) => sum + item.file.size, 0);
      summary.textContent = `${state.files.length} image${state.files.length > 1 ? 's' : ''} · ${formatBytes(total)}`;
    }

    function clearAll() {
      for (const item of state.files) URL.revokeObjectURL(item.url);
      state.files = [];
      refresh();
    }

    async function run() {
      if (state.busy || !state.files.length) return;
      state.busy = true;
      buildBtn.disabled = true;
      buildLabel.textContent = 'Création…';
      try {
        const items = state.files.map((item) => ({
          file: item.file, bytes: item.bytes, type: item.type, name: item.file.name,
        }));
        const bytes = await imagesToPdf(items, {
          pageSize: sizeSelect.value,
          orientation: orientationSelect.value,
          margin: Number(marginSelect.value) * MM,
        });
        const base = (nameInput.value.trim() || `images-${timestamp()}`).replace(/\.pdf$/i, '');
        const name = `${base}.pdf`;
        downloadBlob(new Blob([bytes], { type: 'application/pdf' }), name);
        toast(`PDF créé : ${state.files.length} page(s) → ${name}`, 'ok');
      } catch (err) {
        fail(err);
      } finally {
        state.busy = false;
        buildBtn.disabled = false;
        buildLabel.textContent = 'Créer le PDF';
      }
    }

    return () => {
      for (const url of state.urls) URL.revokeObjectURL(url);
    };
  },
};
