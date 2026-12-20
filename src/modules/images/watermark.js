import {
  h, iconEl, toast, fail, downloadBlob, formatBytes, isImage, baseName, uniqueName, zipBlob,
} from '../../core/dom.js';
import { createDropzone, fileRow, miniButton, hint } from '../../core/ui.js';
import { loadImageFile, canvasToBlob } from '../../core/image-utils.js';

const OUTPUTS = {
  'image/jpeg': { mime: 'image/jpeg', ext: 'jpg', quality: 0.92 },
  'image/webp': { mime: 'image/webp', ext: 'webp', quality: 0.92 },
  'image/png': { mime: 'image/png', ext: 'png', quality: 1 },
};

export default {
  id: 'watermark',
  name: 'Ajouter un filigrane',
  short: 'Filigrane',
  icon: 'sparkles',
  description: 'Ajoute un filigrane texte personnalisable à un lot d’images.',

  render(root) {
    const state = { files: [], busy: false };

    const drop = createDropzone({
      accept: 'image/*',
      multiple: true,
      title: 'Dépose tes images ici',
      subtitle: 'PNG, JPEG, WebP… — le filigrane sera appliqué à toutes',
      onFiles: addFiles,
    });
    const dropPanel = h('div', { class: 'panel' }, drop);

    const list = h('div', { class: 'file-list' });
    const listPanel = h('div', { class: 'panel', hidden: true },
      h('div', { class: 'panel-head' },
        h('h2', { text: 'Images à filigraner' }),
        h('button', {
          type: 'button', class: 'btn ghost sm',
          onclick: () => clearAll(),
        }, iconEl('trash', 14), h('span', { text: 'Vider' })),
      ),
      list,
    );

    const textInput = h('input', { type: 'text', value: 'File Forge', spellcheck: false });
    const positionSelect = h('select', {},
      h('option', { value: 'bottom-right', text: 'En bas à droite' }),
      h('option', { value: 'bottom-left', text: 'En bas à gauche' }),
      h('option', { value: 'top-right', text: 'En haut à droite' }),
      h('option', { value: 'top-left', text: 'En haut à gauche' }),
      h('option', { value: 'center', text: 'Au centre' }),
    );
    const sizeSelect = h('select', {},
      h('option', { value: '3', text: 'Petit (3 % de la largeur)' }),
      h('option', { value: '5', text: 'Moyen (5 % de la largeur)', selected: true }),
      h('option', { value: '8', text: 'Grand (8 % de la largeur)' }),
    );
    sizeSelect.value = '5';
    const opacitySelect = h('select', {},
      h('option', { value: '25', text: '25 %' }),
      h('option', { value: '50', text: '50 %' }),
      h('option', { value: '75', text: '75 %', selected: true }),
      h('option', { value: '100', text: '100 %' }),
    );
    opacitySelect.value = '75';
    const colorInput = h('input', {
      type: 'color', value: '#ffffff',
      style: { width: '100%', height: '38px', padding: '2px', cursor: 'pointer' },
    });
    const summary = h('span', { class: 'stat' });

    const buildLabel = h('span', { text: 'Appliquer le filigrane' });
    const buildBtn = h('button', { type: 'button', class: 'btn primary', onclick: () => run() },
      iconEl('sparkles', 16), buildLabel);

    const optionsPanel = h('div', { class: 'panel', hidden: true },
      h('div', { class: 'panel-head' }, h('h2', { text: 'Filigrane' }), summary),
      h('div', { class: 'field-row' },
        h('div', { class: 'field', style: { flex: '2 1 220px' } },
          h('label', { text: 'Texte du filigrane' }), textInput),
        h('div', { class: 'field' }, h('label', { text: 'Position' }), positionSelect),
        h('div', { class: 'field' }, h('label', { text: 'Taille' }), sizeSelect),
        h('div', { class: 'field' }, h('label', { text: 'Opacité' }), opacitySelect),
        h('div', { class: 'field', style: { flex: '0 0 90px' } }, h('label', { text: 'Couleur' }), colorInput),
      ),
      h('div', { style: { marginTop: '16px' } }, buildBtn),
    );

    root.append(dropPanel, listPanel, optionsPanel,
      hint('Le filigrane est gravé dans l’image. Plusieurs images produisent un fichier ZIP.'));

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

    function drawWatermark(ctx, width, height, text) {
      const size = Math.max(14, Math.round(width * (Number(sizeSelect.value) / 100)));
      const margin = Math.max(12, Math.round(width * 0.025));
      const font = `600 ${size}px "Segoe UI", Arial, sans-serif`;
      ctx.save();
      ctx.font = font;
      ctx.globalAlpha = Number(opacitySelect.value) / 100;
      ctx.fillStyle = colorInput.value;
      ctx.shadowColor = 'rgba(0, 0, 0, .45)';
      ctx.shadowBlur = Math.max(2, Math.round(size * 0.08));
      ctx.shadowOffsetX = Math.max(1, Math.round(size * 0.03));
      ctx.shadowOffsetY = Math.max(1, Math.round(size * 0.03));

      const metrics = ctx.measureText(text);
      const textWidth = metrics.width;
      const textHeight = metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent || size;
      const pos = positionSelect.value;
      let x;
      let y;
      if (pos === 'bottom-right') {
        x = width - margin - textWidth;
        y = height - margin;
      } else if (pos === 'bottom-left') {
        x = margin;
        y = height - margin;
      } else if (pos === 'top-right') {
        x = width - margin - textWidth;
        y = margin + textHeight;
      } else if (pos === 'top-left') {
        x = margin;
        y = margin + textHeight;
      } else {
        x = (width - textWidth) / 2;
        y = (height + textHeight) / 2;
      }
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(text, x, y);
      ctx.restore();
    }

    async function run() {
      if (state.busy || !state.files.length) return;
      const text = textInput.value.trim();
      if (!text) {
        toast('Entre un texte de filigrane.', 'info');
        return;
      }
      state.busy = true;
      buildBtn.disabled = true;
      buildLabel.textContent = 'Application…';
      try {
        const used = new Set();
        const entries = [];
        for (const item of state.files) {
          const img = await loadImageFile(item.file);
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0);
          drawWatermark(ctx, canvas.width, canvas.height, text);

          const out = OUTPUTS[item.file.type] || OUTPUTS['image/png'];
          const blob = await canvasToBlob(canvas, out.mime, out.quality);
          const name = uniqueName(`${baseName(item.file.name)}-filigrane.${out.ext}`, used);
          entries.push({ name, blob });
        }

        if (entries.length === 1) {
          downloadBlob(entries[0].blob, entries[0].name);
          toast(`Filigrane appliqué : ${entries[0].name}`, 'ok');
        } else {
          const zipEntries = [];
          for (const entry of entries) {
            zipEntries.push({ name: entry.name, data: new Uint8Array(await entry.blob.arrayBuffer()) });
          }
          downloadBlob(zipBlob(zipEntries), 'images-filigranees.zip');
          toast(`${entries.length} images filigranées en ZIP.`, 'ok');
        }
      } catch (err) {
        fail(err);
      } finally {
        state.busy = false;
        buildBtn.disabled = false;
        buildLabel.textContent = 'Appliquer le filigrane';
      }
    }

    return () => {
      for (const item of state.files) URL.revokeObjectURL(item.url);
    };
  },
};
