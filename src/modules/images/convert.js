import {
  h, iconEl, toast, fail, downloadBlob, formatBytes, isImage, baseName, uniqueName, zipBlob,
} from '../../core/dom.js';
import { createDropzone, fileRow, miniButton, hint } from '../../core/ui.js';
import { loadImageFile, canvasToBlob } from '../../core/image-utils.js';

const FORMATS = {
  jpeg: { mime: 'image/jpeg', ext: 'jpg', label: 'JPEG' },
  png: { mime: 'image/png', ext: 'png', label: 'PNG' },
  webp: { mime: 'image/webp', ext: 'webp', label: 'WebP' },
};

export default {
  id: 'convert',
  name: 'Convertir & compresser des images',
  short: 'Convertir',
  icon: 'image',
  description: 'Convertit un lot d’images en PNG, JPEG ou WebP, avec qualité et dimensions réglables.',

  render(root) {
    const state = { files: [], busy: false };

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
        h('h2', { text: 'Images à convertir' }),
        h('button', {
          type: 'button', class: 'btn ghost sm',
          onclick: () => clearAll(),
        }, iconEl('trash', 14), h('span', { text: 'Vider' })),
      ),
      list,
    );

    const formatSelect = h('select', {},
      h('option', { value: 'jpeg', text: 'JPEG (.jpg)' }),
      h('option', { value: 'png', text: 'PNG (.png)' }),
      h('option', { value: 'webp', text: 'WebP (.webp)' }),
    );
    const qualitySelect = h('select', {},
      h('option', { value: '0.6', text: '60 %' }),
      h('option', { value: '0.75', text: '75 %' }),
      h('option', { value: '0.85', text: '85 %' }),
      h('option', { value: '0.92', text: '92 %' }),
      h('option', { value: '1', text: '100 %' }),
    );
    qualitySelect.value = '0.85';
    const maxWidthInput = h('input', { type: 'number', min: '1', placeholder: 'Original', spellcheck: false });
    const maxHeightInput = h('input', { type: 'number', min: '1', placeholder: 'Original', spellcheck: false });
    const summary = h('span', { class: 'stat' });

    const buildLabel = h('span', { text: 'Convertir' });
    const buildBtn = h('button', { type: 'button', class: 'btn primary', onclick: () => run() },
      iconEl('download', 16), buildLabel);

    const optionsPanel = h('div', { class: 'panel', hidden: true },
      h('div', { class: 'panel-head' }, h('h2', { text: 'Options de conversion' }), summary),
      h('div', { class: 'field-row' },
        h('div', { class: 'field' }, h('label', { text: 'Format de sortie' }), formatSelect),
        h('div', { class: 'field' }, h('label', { text: 'Qualité (JPEG / WebP)' }), qualitySelect),
        h('div', { class: 'field' }, h('label', { text: 'Largeur max (px)' }), maxWidthInput),
        h('div', { class: 'field' }, h('label', { text: 'Hauteur max (px)' }), maxHeightInput),
      ),
      h('div', { style: { marginTop: '16px' } }, buildBtn),
    );

    formatSelect.addEventListener('change', () => {
      qualitySelect.disabled = formatSelect.value === 'png';
    });

    root.append(dropPanel, listPanel, optionsPanel,
      hint('Les dimensions vides conservent la taille d’origine. Plusieurs images produisent un fichier ZIP.'));

    async function addFiles(files) {
      const images = files.filter(isImage);
      if (images.length !== files.length) {
        toast('Certains fichiers ignorés : ce ne sont pas des images.', 'info');
      }
      for (const file of images) {
        try {
          const img = await loadImageFile(file);
          state.files.push({
            key: crypto.randomUUID(),
            file,
            url: URL.createObjectURL(file),
            width: img.naturalWidth,
            height: img.naturalHeight,
          });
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
        meta: `${formatBytes(item.file.size)} · ${item.width} × ${item.height} px`,
        thumb: h('img', { class: 'file-thumb', src: item.url, alt: '' }),
        actions: miniButton('trash', 'Retirer', () => {
          state.files = state.files.filter((entry) => entry !== item);
          URL.revokeObjectURL(item.url);
          refresh();
        }, 'danger'),
      })));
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
      buildLabel.textContent = 'Conversion…';
      try {
        const format = FORMATS[formatSelect.value] || FORMATS.jpeg;
        const quality = Number(qualitySelect.value);
        const maxWidth = parseInt(maxWidthInput.value, 10) || 0;
        const maxHeight = parseInt(maxHeightInput.value, 10) || 0;
        const used = new Set();
        const entries = [];

        for (const item of state.files) {
          const img = await loadImageFile(item.file);
          let targetWidth = img.naturalWidth;
          let targetHeight = img.naturalHeight;
          if (maxWidth > 0 && targetWidth > maxWidth) {
            targetHeight = Math.max(1, Math.round(targetHeight * (maxWidth / targetWidth)));
            targetWidth = maxWidth;
          }
          if (maxHeight > 0 && targetHeight > maxHeight) {
            targetWidth = Math.max(1, Math.round(targetWidth * (maxHeight / targetHeight)));
            targetHeight = maxHeight;
          }

          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, targetWidth);
          canvas.height = Math.max(1, targetHeight);
          const ctx = canvas.getContext('2d');
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          if (format.mime === 'image/jpeg') {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const blob = await canvasToBlob(canvas, format.mime, quality);
          const name = uniqueName(`${baseName(item.file.name)}.${format.ext}`, used);
          entries.push({ name, blob });
        }

        if (entries.length === 1) {
          downloadBlob(entries[0].blob, entries[0].name);
          toast(`Image convertie : ${entries[0].name}`, 'ok');
        } else {
          const zipEntries = [];
          for (const entry of entries) {
            zipEntries.push({ name: entry.name, data: new Uint8Array(await entry.blob.arrayBuffer()) });
          }
          downloadBlob(zipBlob(zipEntries), 'images-converties.zip');
          toast(`${entries.length} images converties en ZIP.`, 'ok');
        }
      } catch (err) {
        fail(err);
      } finally {
        state.busy = false;
        buildBtn.disabled = false;
        buildLabel.textContent = 'Convertir';
      }
    }

    return () => {
      for (const item of state.files) URL.revokeObjectURL(item.url);
    };
  },
};
