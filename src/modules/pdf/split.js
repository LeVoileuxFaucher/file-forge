import {
  h, iconEl, toast, fail, downloadBlob, formatBytes, isPdf, baseName, timestamp,
  parseRanges, rangesToIndices, zipBlob, uniqueName,
} from '../../core/dom.js';
import { createDropzone, hint } from '../../core/ui.js';
import { openDocument } from '../../core/pdf-render.js';
import { extractPages } from '../../core/pdf-engine.js';

export default {
  id: 'split',
  name: 'Extraire / Découper',
  short: 'Découper',
  icon: 'scissors',
  description: 'Récupère une sélection de pages, ou découpe un PDF en plusieurs fichiers.',

  render(root) {
    const state = { bytes: null, name: '', count: 0, busy: false };

    const drop = createDropzone({
      accept: 'application/pdf,.pdf',
      multiple: false,
      title: 'Dépose un PDF à découper',
      onFiles: load,
    });
    const dropPanel = h('div', { class: 'panel' }, drop);

    const title = h('h2');
    const stats = h('span', { class: 'stat' });
    const rangesInput = h('input', {
      type: 'text',
      value: '',
      placeholder: 'ex. 1-3, 5, 8-',
      spellcheck: false,
      oninput: () => updateCount(),
    });
    const modeSelect = h('select', {},
      h('option', { value: 'single', text: 'Un seul PDF avec les pages choisies' }),
      h('option', { value: 'ranges', text: 'Un PDF par plage (ZIP si plusieurs)' }),
      h('option', { value: 'each', text: 'Un PDF par page (ZIP)' }),
    );
    const countLabel = h('span', { class: 'stat', text: 'Toutes les pages' });
    const nameInput = h('input', { type: 'text', spellcheck: false });

    const runBtn = h('button', {
      type: 'button', class: 'btn primary',
      onclick: () => run(),
      html: `${iconEl('download', 16).innerHTML}<span>Extraire</span>`,
    });

    const panel = h('div', { class: 'panel', hidden: true },
      h('div', { class: 'panel-head' }, title, stats),
      h('div', { class: 'field-row' },
        h('div', { class: 'field', style: { flex: '2 1 260px' } },
          h('label', { text: 'Pages à extraire' }),
          rangesInput,
          h('div', { class: 'chips', style: { marginTop: '2px' } },
            chip('Toutes', () => { rangesInput.value = `1-${state.count}`; updateCount(); }),
            chip('1-3', () => { rangesInput.value = `1-${Math.min(3, state.count)}`; updateCount(); }),
            chip('Paires', () => { rangesInput.value = evens(state.count); updateCount(); }),
            chip('Impaires', () => { rangesInput.value = odds(state.count); updateCount(); }),
          ),
        ),
        h('div', { class: 'field' },
          h('label', { text: 'Mode de sortie' }),
          modeSelect,
        ),
      ),
      h('div', { class: 'field-row', style: { marginTop: '14px' } },
        h('div', { class: 'field', style: { flex: '2 1 260px' } },
          h('label', { text: 'Nom de base des fichiers' }),
          nameInput,
        ),
        h('div', { class: 'field', style: { justifyContent: 'flex-end' } },
          h('label', { text: 'Pages retenues' }),
          countLabel,
        ),
      ),
      h('div', { style: { marginTop: '16px', display: 'flex', gap: '10px', alignItems: 'center' } },
        runBtn,
        h('button', {
          type: 'button', class: 'btn ghost',
          onclick: () => reset(),
          html: `${iconEl('undo', 15).innerHTML}<span>Changer de fichier</span>`,
        }),
      ),
    );

    root.append(dropPanel, panel, hint('Exemples de plages : « 1-3 » (pages 1 à 3), « 5 » (page 5 seule), « 8- » (de la page 8 à la fin).'));

    function chip(label, onClick) {
      return h('button', { type: 'button', class: 'chip', text: label, onclick: onClick });
    }

    async function load(files) {
      const file = files.find(isPdf);
      if (!file) return toast('Ce fichier n’est pas un PDF.', 'error');
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const doc = await openDocument(bytes);
        const count = doc.numPages;
        await doc.destroy();
        state.bytes = bytes;
        state.name = file.name;
        state.count = count;

        title.textContent = file.name;
        stats.textContent = `${count} pages · ${formatBytes(file.size)}`;
        rangesInput.value = `1-${count}`;
        nameInput.value = baseName(file.name);
        dropPanel.hidden = true;
        panel.hidden = false;
        updateCount();
      } catch (err) {
        fail(err);
      }
    }

    function currentRanges() {
      try {
        return parseRanges(rangesInput.value, state.count);
      } catch {
        return [];
      }
    }

    function updateCount() {
      const ranges = currentRanges();
      const total = ranges.reduce((sum, range) => sum + (range.end - range.start + 1), 0);
      countLabel.textContent = total
        ? `${total} page${total > 1 ? 's' : ''}`
        : 'Aucune page valide';
    }

    function reset() {
      state.bytes = null;
      state.name = '';
      state.count = 0;
      panel.hidden = true;
      dropPanel.hidden = false;
      rangesInput.value = '';
      nameInput.value = '';
    }

    async function run() {
      if (state.busy) return;
      let ranges;
      try {
        ranges = parseRanges(rangesInput.value, state.count);
      } catch (err) {
        return toast(err.message, 'error');
      }
      if (!ranges.length) return toast('Indique au moins une page.', 'error');

      const base = (nameInput.value.trim() || baseName(state.name)).replace(/\.pdf$/i, '');
      state.busy = true;
      runBtn.disabled = true;
      try {
        const mode = modeSelect.value;

        if (mode === 'single') {
          const indices = rangesToIndices(ranges);
          const bytes = await extractPages(state.bytes, indices, base);
          const name = `${base}-extrait.pdf`;
          downloadBlob(new Blob([bytes], { type: 'application/pdf' }), name);
          toast(`${indices.length} page(s) extraite(s) → ${name}`, 'ok');
          return;
        }

        const groups = mode === 'each'
          ? Array.from({ length: state.count }, (_, i) => ({ start: i + 1, end: i + 1 }))
          : ranges;

        const used = new Set();
        const entries = [];
        for (const group of groups) {
          const indices = rangesToIndices([group]);
          const bytes = await extractPages(state.bytes, indices, base);
          const label = group.start === group.end
            ? `p${String(group.start).padStart(3, '0')}`
            : `p${String(group.start).padStart(3, '0')}-${String(group.end).padStart(3, '0')}`;
          entries.push({ name: uniqueName(`${base}-${label}.pdf`, used), data: bytes });
        }

        if (entries.length === 1) {
          downloadBlob(new Blob([entries[0].data], { type: 'application/pdf' }), entries[0].name);
          toast(`PDF généré → ${entries[0].name}`, 'ok');
        } else {
          downloadBlob(zipBlob(entries), `${base}-decoupe.zip`);
          toast(`${entries.length} PDF générés → ${base}-decoupe.zip`, 'ok');
        }
      } catch (err) {
        fail(err);
      } finally {
        state.busy = false;
        runBtn.disabled = false;
      }
    }

    return () => {};
  },
};

function evens(count) {
  const pages = [];
  for (let n = 2; n <= count; n += 2) pages.push(n);
  return pages.join(', ');
}

function odds(count) {
  const pages = [];
  for (let n = 1; n <= count; n += 2) pages.push(n);
  return pages.join(', ');
}
