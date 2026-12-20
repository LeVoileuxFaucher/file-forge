import {
  h, iconEl, toast, fail, formatBytes,
} from '../../core/dom.js';
import { createDropzone, fileRow, miniButton, createProgress, hint } from '../../core/ui.js';
import { uploadJob, watchJob, triggerDownload } from '../../core/jobs.js';

const OFFICE_EXT = /\.(doc|docx|xls|xlsx|ppt|pptx)$/i;

export default {
  id: 'office',
  name: 'Bureautique → PDF',
  short: 'Bureautique',
  icon: 'file',
  description: 'Convertit un document Word, un classeur Excel ou une présentation PowerPoint en PDF.',

  render(root) {
    let file = null;
    let busy = false;
    let stopWatch = null;
    let destroyed = false;

    const drop = createDropzone({
      accept: '.doc,.docx,.xls,.xlsx,.ppt,.pptx',
      multiple: false,
      title: 'Dépose un document bureautique ici',
      subtitle: 'Word (.doc, .docx), Excel (.xls, .xlsx), PowerPoint (.ppt, .pptx)',
      onFiles: (files) => setFile(files[0]),
    });
    const dropPanel = h('div', { class: 'panel' }, drop);

    const list = h('div', { class: 'file-list' });
    const listPanel = h('div', { class: 'panel', hidden: true },
      h('div', { class: 'panel-head' }, h('h2', { text: 'Document source' })),
      list,
    );

    const runLabel = h('span', { text: 'Convertir en PDF' });
    const runBtn = h('button', {
      type: 'button', class: 'btn primary',
      onclick: () => run(),
    }, iconEl('download', 16), runLabel);
    const actionPanel = h('div', { class: 'panel', hidden: true }, runBtn);

    const progress = createProgress('Préparation…');
    const logPre = h('pre', { class: 'media-log', hidden: true });
    const statusPanel = h('div', { class: 'panel media-status', hidden: true }, progress.el, logPre);

    const resultList = h('div', { class: 'file-list' });
    const resultPanel = h('div', { class: 'panel', hidden: true },
      h('div', { class: 'panel-head' }, h('h2', { text: 'PDF généré' })),
      resultList,
    );

    root.append(dropPanel, listPanel, actionPanel,
      hint('La conversion utilise Microsoft Office installé sur ta machine. Le PDF est téléchargé automatiquement.'),
      statusPanel, resultPanel);

    function setFile(selected) {
      if (!selected) return;
      if (!OFFICE_EXT.test(selected.name)) {
        toast('Choisis un document Word, Excel ou PowerPoint.', 'info');
        return;
      }
      file = selected;
      refresh();
    }

    function refresh() {
      listPanel.hidden = !file;
      actionPanel.hidden = !file;
      drop.classList.toggle('compact', !!file);
      list.replaceChildren();
      if (file) {
        list.append(fileRow({
          key: 'source',
          name: file.name,
          meta: formatBytes(file.size),
          draggable: false,
          thumb: h('span', { class: 'file-thumb', html: iconEl('file', 18).innerHTML }),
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
      runLabel.textContent = value ? 'Conversion…' : 'Convertir en PDF';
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
          h('span', { class: 'file-thumb', html: iconEl('file', 18).innerHTML }),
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
      setBusy(true);
      resultPanel.hidden = true;
      resultList.replaceChildren();
      logPre.hidden = true;
      statusPanel.hidden = false;
      progress.set(0, 'Envoi du document…');
      try {
        const job = await uploadJob('/api/docs/office-to-pdf', file);
        if (destroyed) return;
        renderJob(job);
        stopWatch = watchJob(job.id, {
          onUpdate: renderJob,
          onDone: (finished) => {
            setBusy(false);
            statusPanel.hidden = true;
            const files = finished.files || [];
            renderResult(files);
            toast('Document converti en PDF !', 'ok');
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
