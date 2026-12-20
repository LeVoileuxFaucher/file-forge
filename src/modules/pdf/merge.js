import {
  h, iconEl, toast, fail, downloadBlob, formatBytes, isPdf, baseName, timestamp,
  makeSortable,
} from '../../core/dom.js';
import { createDropzone, fileRow, miniButton, hint } from '../../core/ui.js';
import { composePdf, pdfPageCount } from '../../core/pdf-engine.js';

export default {
  id: 'merge',
  name: 'Fusionner des PDF',
  short: 'Fusionner',
  icon: 'merge',
  description: 'Combine plusieurs PDF en un seul document, dans l’ordre de ton choix.',

  render(root) {
    const state = { files: [], busy: false };

    const list = h('div', { class: 'file-list' });
    const listPanel = h('div', { class: 'panel', hidden: true },
      h('div', { class: 'panel-head' },
        h('h2', { text: 'Fichiers à fusionner' }),
        h('button', {
          type: 'button', class: 'btn ghost sm',
          onclick: () => { state.files = []; refresh(); },
          html: `${iconEl('trash', 14).innerHTML}<span>Vider</span>`,
        }),
      ),
      list,
    );

    const nameInput = h('input', { type: 'text', value: 'fusion.pdf', spellcheck: false });
    const summary = h('span', { class: 'stat' });
    const mergeLabel = h('span', { text: 'Fusionner' });
    const mergeBtn = h('button', {
      type: 'button', class: 'btn primary',
      onclick: () => run(),
    }, iconEl('layers', 16), mergeLabel);

    const actions = h('div', { class: 'toolbar', hidden: true },
      summary,
      h('span', { class: 'spacer' }),
      h('div', { class: 'field', style: { minWidth: '190px' } },
        h('label', { text: 'Nom du fichier final' }), nameInput),
      mergeBtn,
    );

    const drop = createDropzone({
      accept: 'application/pdf,.pdf',
      multiple: true,
      title: 'Dépose tes PDF ici',
      subtitle: 'ou clique pour en choisir plusieurs — ils seront fusionnés dans l’ordre affiché',
      onFiles: addFiles,
    });

    const dropPanel = h('div', { class: 'panel' }, drop);

    root.append(dropPanel, hint('Glisse les lignes pour changer l’ordre, puis clique sur « Fusionner ». Tes fichiers ne quittent jamais ton ordinateur.'), listPanel, actions);

    makeSortable(list, {
      selector: '.file-item',
      onReorder: (order) => {
        const byKey = new Map(state.files.map((file) => [String(file.key), file]));
        state.files = order.map((key) => byKey.get(key)).filter(Boolean);
        refreshStats();
      },
    });

    async function addFiles(files) {
      const pdfs = files.filter(isPdf);
      if (pdfs.length !== files.length) toast('Certains fichiers ignorés : ce ne sont pas des PDF.', 'info');
      if (!pdfs.length) return;

      for (const file of pdfs) {
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          const pages = await pdfPageCount(bytes);
          state.files.push({ key: crypto.randomUUID(), file, bytes, pages });
        } catch (err) {
          fail(new Error(`${file.name} : ${err.message}`));
        }
      }
      refresh();
      if (pdfs.length === 1) toast(`« ${pdfs[0].name} » ajouté.`, 'ok', 2200);
    }

    function refresh() {
      listPanel.hidden = state.files.length === 0;
      actions.hidden = state.files.length === 0;
      drop.classList.toggle('compact', state.files.length > 0);
      list.replaceChildren(...state.files.map((item) => fileRow({
        key: item.key,
        name: item.file.name,
        meta: `${formatBytes(item.file.size)} · ${item.pages} page${item.pages > 1 ? 's' : ''}`,
        actions: miniButton('trash', 'Retirer', () => {
          state.files = state.files.filter((entry) => entry !== item);
          refresh();
        }, 'danger'),
      })));
      refreshStats();
    }

    function refreshStats() {
      const totalPages = state.files.reduce((sum, item) => sum + item.pages, 0);
      const totalSize = state.files.reduce((sum, item) => sum + item.file.size, 0);
      summary.textContent = `${state.files.length} PDF · ${totalPages} pages · ${formatBytes(totalSize)}`;
    }

    async function run() {
      if (state.busy || state.files.length === 0) return;
      if (state.files.length === 1) {
        toast('Il n’y a qu’un seul PDF : la fusion produira une copie.', 'info');
      }
      state.busy = true;
      mergeBtn.disabled = true;
      mergeLabel.textContent = 'Fusion…';
      try {
        const items = [];
        for (const entry of state.files) {
          for (let index = 0; index < entry.pages; index++) {
            items.push({ bytes: entry.bytes, pageIndex: index });
          }
        }
        const bytes = await composePdf(items, { title: baseName(state.files[0].file.name) });
        const name = (nameInput.value.trim() || `fusion-${timestamp()}`).replace(/\.pdf$/i, '') + '.pdf';
        downloadBlob(new Blob([bytes], { type: 'application/pdf' }), name);
        toast(`PDF fusionné : ${items.length} pages → ${name}`, 'ok');
      } catch (err) {
        fail(err);
      } finally {
        state.busy = false;
        mergeBtn.disabled = false;
        mergeLabel.textContent = 'Fusionner';
      }
    }

    return () => {};
  },
};
