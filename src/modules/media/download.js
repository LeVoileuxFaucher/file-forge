import {
  h, iconEl, toast, fail, formatBytes,
} from '../../core/dom.js';
import { hint, createProgress } from '../../core/ui.js';

export default {
  id: 'download',
  name: 'Télécharger YouTube & Spotify',
  short: 'Médias & Liens',
  icon: 'layers',
  description: 'Télécharge directement une vidéo ou un audio YouTube, ou un morceau Spotify.',

  render(root) {
    let busy = false;
    let pollTimer = null;
    let destroyed = false;

    const urlInput = h('input', {
      type: 'text',
      placeholder: 'Colle un lien YouTube ou Spotify',
      spellcheck: false,
      autocomplete: 'off',
    });
    const formatSelect = h('select', {},
      h('option', { value: 'yt-mp3', text: 'YouTube → Audio MP3' }),
      h('option', { value: 'yt-mp4', text: 'YouTube → Vidéo MP4' }),
      h('option', { value: 'spotify', text: 'Spotify → Audio MP3' }),
    );

    const runLabel = h('span', { text: 'Télécharger' });
    const runBtn = h('button', {
      type: 'button',
      class: 'btn primary',
      onclick: () => start(),
    }, iconEl('download', 16), runLabel);

    const progress = createProgress('Préparation…');
    const logPre = h('pre', { class: 'media-log', hidden: true });
    const statusPanel = h('div', { class: 'panel media-status', hidden: true },
      progress.el,
      logPre,
    );

    const resultList = h('div', { class: 'file-list' });
    const resultPanel = h('div', { class: 'panel', hidden: true },
      h('div', { class: 'panel-head' },
        h('h2', { text: 'Fichiers téléchargés' }),
      ),
      resultList,
    );

    const formPanel = h('div', { class: 'panel', style: { display: 'flex', flexDirection: 'column', gap: '16px' } },
      h('div', { class: 'field' },
        h('label', { text: 'Lien YouTube ou Spotify' }),
        urlInput,
      ),
      h('div', { class: 'field' },
        h('label', { text: 'Format de destination' }),
        formatSelect,
      ),
      runBtn,
    );

    root.append(
      formPanel,
      hint('Le téléchargement est exécuté localement par le serveur File Forge (yt-dlp, spotdl et FFmpeg requis). Les fichiers sont aussi enregistrés dans le dossier downloads du projet.'),
      statusPanel,
      resultPanel,
    );

    function setBusy(value) {
      busy = value;
      runBtn.disabled = value;
      urlInput.disabled = value;
      formatSelect.disabled = value;
      runLabel.textContent = value ? 'Téléchargement…' : 'Télécharger';
    }

    function renderJob(job) {
      const pct = Number(job.progress) || 0;
      progress.set(pct, job.message || (job.status === 'running' ? 'Téléchargement en cours…' : ''));
      if (Array.isArray(job.log) && job.log.length) {
        logPre.hidden = false;
        logPre.textContent = job.log.join('\n');
        logPre.scrollTop = logPre.scrollHeight;
      }
    }

    function renderFiles(files) {
      resultList.replaceChildren(...files.map((file) => {
        const link = h('a', {
          class: 'btn sm',
          href: `${file.url}?download=1`,
          download: file.name,
        }, iconEl('download', 14), h('span', { text: 'Télécharger' }));

        return h('div', { class: 'file-item' },
          h('span', { class: 'file-thumb', html: iconEl('download', 18).innerHTML }),
          h('div', { class: 'file-meta' },
            h('span', { class: 'file-name', text: file.name, title: file.name }),
            h('span', { class: 'file-sub', text: formatBytes(file.size) }),
          ),
          h('div', { class: 'file-actions' }, link),
        );
      }));
      resultPanel.hidden = files.length === 0;
    }

    function triggerSingleDownload(file) {
      const link = h('a', {
        href: `${file.url}?download=1`,
        download: file.name,
        style: { display: 'none' },
      });
      document.body.append(link);
      link.click();
      link.remove();
    }

    async function pollJob(jobId) {
      if (destroyed) return;
      try {
        const response = await fetch(`/api/media/job/${jobId}`, { cache: 'no-store' });
        const job = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(job.error || `Erreur serveur (${response.status})`);
        renderJob(job);

        if (job.status === 'done') {
          setBusy(false);
          statusPanel.hidden = true;
          const files = job.files || [];
          renderFiles(files);
          toast('Téléchargement terminé !', 'ok');
          if (files.length === 1) triggerSingleDownload(files[0]);
          return;
        }
        if (job.status === 'error') {
          setBusy(false);
          progress.set(0, job.error || 'Échec du téléchargement.');
          toast(job.error || 'Échec du téléchargement.', 'error', 6000);
          return;
        }
        pollTimer = setTimeout(() => pollJob(jobId), 600);
      } catch (err) {
        setBusy(false);
        statusPanel.hidden = true;
        fail(err);
      }
    }

    async function start() {
      if (busy) return;
      const url = urlInput.value.trim();
      if (!url) {
        toast('Veuillez entrer un lien valide.', 'info');
        return;
      }

      const format = formatSelect.value;
      setBusy(true);
      resultPanel.hidden = true;
      resultList.replaceChildren();
      logPre.hidden = true;
      logPre.textContent = '';
      statusPanel.hidden = false;
      progress.set(0, 'Démarrage du téléchargement…');

      try {
        const response = await fetch('/api/media/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url, format }),
        });
        const job = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(job.error || `Erreur serveur (${response.status})`);
        pollJob(job.id);
      } catch (err) {
        setBusy(false);
        statusPanel.hidden = true;
        fail(err);
      }
    }

    return () => {
      destroyed = true;
      if (pollTimer) clearTimeout(pollTimer);
    };
  },
};
