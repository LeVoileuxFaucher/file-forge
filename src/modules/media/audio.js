import {
  h, iconEl, toast, fail, formatBytes,
} from '../../core/dom.js';
import { createDropzone, fileRow, miniButton, createProgress, hint } from '../../core/ui.js';
import { uploadJob, watchJob, triggerDownload } from '../../core/jobs.js';
import {
  RANGE_HELP, formatTimestamp, buildRangeParams,
} from './time-range.js?v=6';

const AUDIO_EXT = /\.(mp3|wav|ogg|flac|m4a|aac|opus|wma|mp4|webm|mkv|avi|mov)$/i;

export default {
  id: 'audio',
  name: 'Convertir l’audio',
  short: 'Audio',
  icon: 'layers',
  description: 'Convertit un fichier audio ou extrait la piste audio d’une vidéo en MP3, WAV, OGG, FLAC ou M4A, avec début et fin réglables.',

  render(root) {
    let file = null;
    let busy = false;
    let stopWatch = null;
    let destroyed = false;
    let previewUrl = null;

    const drop = createDropzone({
      accept: 'audio/*,video/*,.' + 'mp3,.wav,.ogg,.flac,.m4a,.aac,.opus,.wma,.mp4,.webm,.mkv,.avi,.mov',
      multiple: false,
      title: 'Dépose un fichier audio ou vidéo ici',
      subtitle: 'ou clique pour en choisir un — MP3, WAV, OGG, FLAC, M4A, MP4, WebM…',
      onFiles: (files) => setFile(files[0]),
    });
    const dropPanel = h('div', { class: 'panel' }, drop);

    const list = h('div', { class: 'file-list' });
    const listPanel = h('div', { class: 'panel', hidden: true },
      h('div', { class: 'panel-head' }, h('h2', { text: 'Fichier source' })),
      list,
    );

    const formatSelect = h('select', {},
      h('option', { value: 'mp3', text: 'MP3' }),
      h('option', { value: 'wav', text: 'WAV' }),
      h('option', { value: 'ogg', text: 'OGG' }),
      h('option', { value: 'flac', text: 'FLAC' }),
      h('option', { value: 'm4a', text: 'M4A (AAC)' }),
    );
    const bitrateSelect = h('select', {},
      h('option', { value: '96', text: '96 kbps' }),
      h('option', { value: '128', text: '128 kbps' }),
      h('option', { value: '192', text: '192 kbps' }),
      h('option', { value: '256', text: '256 kbps' }),
      h('option', { value: '320', text: '320 kbps' }),
    );
    bitrateSelect.value = '192';
    const startInput = h('input', {
      type: 'text',
      inputmode: 'decimal',
      placeholder: 'ex. 0:30',
      spellcheck: false,
      autocomplete: 'off',
    });
    const endInput = h('input', {
      type: 'text',
      inputmode: 'decimal',
      placeholder: 'ex. 1:45',
      spellcheck: false,
      autocomplete: 'off',
    });
    const rangeInfo = h('div', {
      style: { color: 'var(--muted)', fontSize: '12.5px' },
      text: RANGE_HELP,
    });
    const runLabel = h('span', { text: 'Convertir' });
    const runBtn = h('button', {
      type: 'button', class: 'btn primary',
      onclick: () => run(),
    }, iconEl('download', 16), runLabel);

    const optionsPanel = h('div', { class: 'panel', hidden: true },
      h('div', { class: 'field-row' },
        h('div', { class: 'field' }, h('label', { text: 'Début de l’extrait (facultatif)' }), startInput),
        h('div', { class: 'field' }, h('label', { text: 'Fin de l’extrait (facultatif)' }), endInput),
      ),
      h('div', { style: { marginTop: '8px' } }, rangeInfo),
      h('div', { class: 'field-row', style: { marginTop: '16px' } },
        h('div', { class: 'field' }, h('label', { text: 'Format de sortie' }), formatSelect),
        h('div', { class: 'field' }, h('label', { text: 'Débit (MP3 / M4A)' }), bitrateSelect),
      ),
      h('div', { style: { marginTop: '16px' } }, runBtn),
    );

    const progress = createProgress('Préparation…');
    const logPre = h('pre', { class: 'media-log', hidden: true });
    const statusPanel = h('div', { class: 'panel media-status', hidden: true }, progress.el, logPre);

    const resultList = h('div', { class: 'file-list' });
    const resultPanel = h('div', { class: 'panel', hidden: true },
      h('div', { class: 'panel-head' }, h('h2', { text: 'Fichier converti' })),
      resultList,
    );

    root.append(dropPanel, listPanel, optionsPanel,
      hint('La conversion utilise FFmpeg sur ta machine. Le fichier converti est téléchargé automatiquement.'),
      statusPanel, resultPanel);

    formatSelect.addEventListener('change', () => {
      const lossless = ['wav', 'ogg', 'flac'].includes(formatSelect.value);
      bitrateSelect.disabled = lossless;
    });

    function releasePreview() {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
        previewUrl = null;
      }
    }

    function probeDuration(selected) {
      releasePreview();
      rangeInfo.textContent = RANGE_HELP;
      previewUrl = URL.createObjectURL(selected);
      const media = document.createElement(/^audio\//.test(selected.type) ? 'audio' : 'video');
      media.preload = 'metadata';
      media.onloadedmetadata = () => {
        if (!destroyed && file === selected && Number.isFinite(media.duration)) {
          rangeInfo.textContent = `Durée du fichier : ${formatTimestamp(media.duration)} — ${RANGE_HELP}`;
        }
        releasePreview();
      };
      media.onerror = () => releasePreview();
      media.src = previewUrl;
    }

    function setFile(selected) {
      if (!selected) return;
      if (!AUDIO_EXT.test(selected.name) && !/^(audio|video)\//.test(selected.type)) {
        toast('Choisis un fichier audio ou vidéo.', 'info');
        return;
      }
      file = selected;
      startInput.value = '';
      endInput.value = '';
      probeDuration(selected);
      refresh();
    }

    function refresh() {
      listPanel.hidden = !file;
      optionsPanel.hidden = !file;
      drop.classList.toggle('compact', !!file);
      list.replaceChildren();
      if (file) {
        list.append(fileRow({
          key: 'source',
          name: file.name,
          meta: formatBytes(file.size),
          draggable: false,
          thumb: h('span', { class: 'file-thumb', html: iconEl('download', 18).innerHTML }),
          actions: miniButton('trash', 'Retirer', () => {
            file = null;
            releasePreview();
            rangeInfo.textContent = RANGE_HELP;
            refresh();
          }, 'danger'),
        }));
      }
    }

    function setBusy(value) {
      busy = value;
      runBtn.disabled = value;
      startInput.disabled = value;
      endInput.disabled = value;
      formatSelect.disabled = value;
      bitrateSelect.disabled = value || ['wav', 'ogg', 'flac'].includes(formatSelect.value);
      runLabel.textContent = value ? 'Conversion…' : 'Convertir';
    }

    function renderJob(job) {
      progress.set(Number(job.progress) || 0, job.message || 'Conversion en cours…');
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
          h('span', { class: 'file-thumb', html: iconEl('download', 18).innerHTML }),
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
      if (busy || !file) return;
      const range = buildRangeParams(startInput.value, endInput.value);
      if (range.error) {
        toast(range.error, 'info', 4500);
        return;
      }
      const format = formatSelect.value;
      const bitrate = bitrateSelect.value;
      const params = new URLSearchParams({ format, bitrate });
      for (const [key, value] of range.params) params.set(key, value);
      setBusy(true);
      resultPanel.hidden = true;
      resultList.replaceChildren();
      logPre.hidden = true;
      statusPanel.hidden = false;
      progress.set(0, 'Envoi du fichier…');
      try {
        const job = await uploadJob(
          `/api/media/convert-audio?${params.toString()}`,
          file,
        );
        if (destroyed) return;
        renderJob(job);
        stopWatch = watchJob(job.id, {
          onUpdate: renderJob,
          onDone: (finished) => {
            setBusy(false);
            statusPanel.hidden = true;
            const files = finished.files || [];
            renderResult(files);
            toast('Conversion audio terminée !', 'ok');
            if (files.length === 1) triggerDownload(files[0]);
          },
          onError: (err) => {
            setBusy(false);
            progress.set(0, err.message || 'La conversion a échoué.');
            toast(err.message || 'La conversion a échoué.', 'error', 6000);
          },
        });
      } catch (err) {
        setBusy(false);
        statusPanel.hidden = true;
        fail(err);
      }
    }

    refresh();

    return () => {
      destroyed = true;
      releasePreview();
      if (stopWatch) stopWatch();
    };
  },
};
