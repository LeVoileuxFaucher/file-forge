import {
  h, iconEl, toast, fail, formatBytes,
} from '../../core/dom.js';
import { createDropzone, fileRow, miniButton, createProgress, hint } from '../../core/ui.js';
import { uploadJob, watchJob, triggerDownload } from '../../core/jobs.js';

const VIDEO_EXT = /\.(mp4|webm|mkv|avi|mov|m4v|gif|ts|flv)$/i;

export default {
  id: 'video',
  name: 'Convertir la vidéo',
  short: 'Vidéo',
  icon: 'layers',
  description: 'Convertit une vidéo en MP4, WebM ou GIF animé directement sur ta machine.',

  render(root) {
    let file = null;
    let busy = false;
    let stopWatch = null;
    let destroyed = false;

    const drop = createDropzone({
      accept: 'video/*,.mp4,.webm,.mkv,.avi,.mov,.m4v,.gif',
      multiple: false,
      title: 'Dépose une vidéo ici',
      subtitle: 'ou clique pour en choisir une — MP4, WebM, MKV, AVI, MOV, GIF…',
      onFiles: (files) => setFile(files[0]),
    });
    const dropPanel = h('div', { class: 'panel' }, drop);

    const list = h('div', { class: 'file-list' });
    const listPanel = h('div', { class: 'panel', hidden: true },
      h('div', { class: 'panel-head' }, h('h2', { text: 'Vidéo source' })),
      list,
    );

    const formatSelect = h('select', {},
      h('option', { value: 'mp4', text: 'MP4 (H.264 / AAC)' }),
      h('option', { value: 'webm', text: 'WebM (VP8 / Vorbis)' }),
      h('option', { value: 'gif', text: 'GIF animé (480 px, 12 i/s)' }),
    );
    const runLabel = h('span', { text: 'Convertir' });
    const runBtn = h('button', {
      type: 'button', class: 'btn primary',
      onclick: () => run(),
    }, iconEl('download', 16), runLabel);

    const optionsPanel = h('div', { class: 'panel', hidden: true },
      h('div', { class: 'field-row' },
        h('div', { class: 'field' }, h('label', { text: 'Format de sortie' }), formatSelect),
      ),
      h('div', { style: { marginTop: '16px' } }, runBtn),
    );

    const progress = createProgress('Préparation…');
    const logPre = h('pre', { class: 'media-log', hidden: true });
    const statusPanel = h('div', { class: 'panel media-status', hidden: true }, progress.el, logPre);

    const resultList = h('div', { class: 'file-list' });
    const resultPanel = h('div', { class: 'panel', hidden: true },
      h('div', { class: 'panel-head' }, h('h2', { text: 'Vidéo convertie' })),
      resultList,
    );

    root.append(dropPanel, listPanel, optionsPanel,
      hint('La conversion utilise FFmpeg sur ta machine. Le fichier converti est téléchargé automatiquement.'),
      statusPanel, resultPanel);

    function setFile(selected) {
      if (!selected) return;
      if (!VIDEO_EXT.test(selected.name) && !/^video\//.test(selected.type)) {
        toast('Choisis un fichier vidéo.', 'info');
        return;
      }
      file = selected;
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
          thumb: h('span', { class: 'file-thumb', html: iconEl('layers', 18).innerHTML }),
          actions: miniButton('trash', 'Retirer', () => {
            file = null;
            refresh();
          }, 'danger'),
        }));
      }
    }

    function setBusy(value) {
      busy = value;
      runBtn.disabled = value;
      formatSelect.disabled = value;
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
          h('span', { class: 'file-thumb', html: iconEl('layers', 18).innerHTML }),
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
      const format = formatSelect.value;
      setBusy(true);
      resultPanel.hidden = true;
      resultList.replaceChildren();
      logPre.hidden = true;
      statusPanel.hidden = false;
      progress.set(0, 'Envoi de la vidéo…');
      try {
        const job = await uploadJob(
          `/api/media/convert-video?format=${encodeURIComponent(format)}`,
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
            toast('Conversion vidéo terminée !', 'ok');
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
      if (stopWatch) stopWatch();
    };
  },
};
