import {
  h, iconEl, toast, fail, formatBytes,
} from '../../core/dom.js';
import { createDropzone, fileRow, miniButton, createProgress, hint } from '../../core/ui.js';
import { uploadJob, watchJob, triggerDownload } from '../../core/jobs.js';
import {
  RANGE_HELP, formatTimestamp, parseTimestamp,
} from './time-range.js?v=6';

const MEDIA_EXT = /\.(mp3|wav|ogg|flac|m4a|aac|opus|wma|mp4|webm|mkv|avi|mov|m4v|ts|flv|wmv|mpg|mpeg|3gp|ogv)$/i;
const AUDIO_ONLY_EXT = /\.(mp3|wav|ogg|flac|m4a|aac|opus|wma)$/i;
const WAVE_H = 56;
const TRACK_TOP = 60;
const LANE_H = 18;
const MIN_GAP = 0.05;

function colorFor(index) {
  const hue = (index * 57 + 222) % 360;
  return {
    solid: `hsl(${hue}, 85%, 70%)`,
    band: `hsla(${hue}, 80%, 65%, .24)`,
    border: `hsla(${hue}, 85%, 70%, .9)`,
    text: `hsl(${hue}, 90%, 84%)`,
  };
}

export default {
  id: 'cut',
  name: 'Découper audio & vidéo',
  short: 'Découper',
  icon: 'scissors',
  description: 'Découpe un fichier audio ou vidéo en plusieurs extraits : aperçu intégré, timeline glissable et autant de sections (début et fin) que tu veux.',

  render(root) {
    let file = null;
    let busy = false;
    let stopWatch = null;
    let destroyed = false;
    let previewUrl = null;
    let mediaEl = null;
    let mediaDuration = null;
    let isAudioSource = false;
    let wavePeaks = null;
    let waveformToken = 0;
    let previewStopAt = null;
    let scrubbing = false;
    let nextRowId = 1;
    let rows = [];
    let resizeObserver = null;

    const drop = createDropzone({
      accept: 'audio/*,video/*,.mp3,.wav,.ogg,.flac,.m4a,.aac,.opus,.wma,.mp4,.webm,.mkv,.avi,.mov,.m4v,.ts,.flv,.wmv,.mpg,.mpeg,.3gp,.ogv',
      multiple: false,
      title: 'Dépose un fichier audio ou vidéo ici',
      subtitle: 'ou clique pour en choisir un — MP3, WAV, M4A, MP4, WebM, MKV, MOV…',
      onFiles: (files) => setFile(files[0]),
    });
    const dropPanel = h('div', { class: 'panel' }, drop);

    const list = h('div', { class: 'file-list' });
    const listPanel = h('div', { class: 'panel', hidden: true },
      h('div', { class: 'panel-head' }, h('h2', { text: 'Fichier source' })),
      list,
    );

    /* ---------- aperçu média + timeline ---------- */
    const mediaHost = h('div', { style: { marginBottom: '14px' } });
    const durationInfo = h('div', {
      style: { color: 'var(--muted)', fontSize: '12.5px' },
      text: RANGE_HELP,
    });
    const waveCanvas = h('canvas', {
      style: {
        position: 'absolute', top: '0', left: '0', width: '100%',
        height: `${WAVE_H}px`, pointerEvents: 'none', zIndex: 1,
      },
    });
    const playhead = h('div', {
      style: {
        position: 'absolute', top: '0', bottom: '0', width: '2px', marginLeft: '-1px',
        background: '#fff', boxShadow: '0 0 8px rgba(109, 124, 255, .9)',
        left: '0%', pointerEvents: 'none', zIndex: 5,
      },
    });
    const timeline = h('div', {
      class: 'cut-timeline',
      style: {
        position: 'relative', height: `${TRACK_TOP + LANE_H + 8}px`,
        borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)',
        background: 'var(--panel-2)', overflow: 'hidden', userSelect: 'none',
        touchAction: 'none', cursor: 'pointer',
      },
    }, waveCanvas, playhead);
    const startLabel = h('span', { text: '0:00' });
    const positionLabel = h('span', { text: 'Position : 0:00' });
    const endLabel = h('span', { text: '0:00' });
    const timelineLabels = h('div', {
      style: {
        display: 'flex', justifyContent: 'space-between', gap: '10px',
        fontSize: '11.5px', color: 'var(--faint)', marginTop: '5px',
      },
    }, startLabel, positionLabel, endLabel);
    const timelineWrap = h('div', { style: { marginTop: '12px' } }, timeline, timelineLabels);

    const sectionsBox = h('div', {
      style: { display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '14px' },
    });
    const addBtn = h('button', {
      type: 'button', class: 'btn sm',
      style: { marginTop: '12px' },
      onclick: () => addSection(),
    }, iconEl('plus', 14), h('span', { text: 'Ajouter une section' }));

    const runLabel = h('span', { text: 'Découper' });
    const runBtn = h('button', {
      type: 'button', class: 'btn primary',
      onclick: () => run(),
    }, iconEl('scissors', 16), runLabel);

    const optionsPanel = h('div', { class: 'panel', hidden: true },
      mediaHost,
      durationInfo,
      timelineWrap,
      h('div', { class: 'panel-head', style: { marginTop: '18px' } },
        h('h2', { text: 'Sections à découper' })),
      sectionsBox,
      addBtn,
      h('div', { style: { marginTop: '16px' } }, runBtn),
    );

    const progress = createProgress('Préparation…');
    const logPre = h('pre', { class: 'media-log', hidden: true });
    const statusPanel = h('div', { class: 'panel media-status', hidden: true }, progress.el, logPre);

    const resultList = h('div', { class: 'file-list' });
    const resultPanel = h('div', { class: 'panel', hidden: true },
      h('div', { class: 'panel-head' }, h('h2', { text: 'Extraits découpés' })),
      resultList,
    );

    root.append(dropPanel, listPanel, optionsPanel,
      hint('Aperçu intégré : écoute l’audio ou regarde la vidéo, déplace le curseur sur la timeline et glisse les poignées de chaque section — ou saisis les temps à la main. Chaque section donne un fichier séparé (vidéo → MP4, audio → même format).'),
      statusPanel, resultPanel);

    /* ---------- waveform ---------- */
    function drawWaveform() {
      const width = Math.max(1, Math.round(timeline.clientWidth));
      const dpr = window.devicePixelRatio || 1;
      const cw = Math.round(width * dpr);
      const ch = Math.round(WAVE_H * dpr);
      if (waveCanvas.width !== cw || waveCanvas.height !== ch) {
        waveCanvas.width = cw;
        waveCanvas.height = ch;
      }
      const ctx = waveCanvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, WAVE_H);
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(147, 156, 177, .14)';
      for (let i = 1; i < 10; i++) {
        const x = Math.round(width * i / 10) + 0.5;
        ctx.beginPath();
        ctx.moveTo(x, 6);
        ctx.lineTo(x, WAVE_H - 4);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(147, 156, 177, .22)';
      ctx.beginPath();
      ctx.moveTo(0, Math.round(WAVE_H / 2) + 0.5);
      ctx.lineTo(width, Math.round(WAVE_H / 2) + 0.5);
      ctx.stroke();
      if (wavePeaks && wavePeaks.length) {
        const n = wavePeaks.length;
        const step = width / n;
        const barWidth = Math.max(1, step * 0.62);
        ctx.fillStyle = 'rgba(109, 124, 255, .55)';
        for (let i = 0; i < n; i++) {
          const amp = Math.max(0.6, wavePeaks[i] * (WAVE_H * 0.44));
          ctx.fillRect(i * step, WAVE_H / 2 - amp, barWidth, amp * 2);
        }
      }
    }

    async function loadWaveform(selected, token) {
      wavePeaks = null;
      drawWaveform();
      if (!isAudioSource || selected.size > 80 * 1024 * 1024) return;
      try {
        const buffer = await selected.arrayBuffer();
        const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
        if (!Ctx) return;
        const offline = new Ctx(1, 1, 44100);
        const audioBuffer = await offline.decodeAudioData(buffer);
        if (destroyed || file !== selected || token !== waveformToken) return;
        const buckets = 420;
        const channel = audioBuffer.getChannelData(0);
        const step = Math.max(1, Math.floor(channel.length / buckets));
        const peaks = new Float32Array(buckets);
        let maxPeak = 0;
        for (let i = 0; i < buckets; i++) {
          const start = i * step;
          const end = Math.min(channel.length, start + step);
          let peak = 0;
          for (let j = start; j < end; j++) {
            const value = Math.abs(channel[j]);
            if (value > peak) peak = value;
          }
          peaks[i] = peak;
          if (peak > maxPeak) maxPeak = peak;
        }
        if (maxPeak > 0) {
          for (let i = 0; i < buckets; i++) peaks[i] = Math.min(1, peaks[i] / maxPeak);
        }
        if (destroyed || file !== selected || token !== waveformToken) return;
        wavePeaks = peaks;
        drawWaveform();
      } catch (err) {
        // La waveform est un bonus : certains formats ne sont pas décodables par le navigateur.
      }
    }

    /* ---------- lecteur média ---------- */
    function releasePreview() {
      waveformToken += 1;
      if (mediaEl) {
        mediaEl.pause();
        mediaEl.removeAttribute('src');
        mediaEl.load();
        mediaEl.remove();
        mediaEl = null;
      }
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
        previewUrl = null;
      }
      mediaDuration = null;
      previewStopAt = null;
      scrubbing = false;
      wavePeaks = null;
    }

    function setupMedia(selected) {
      releasePreview();
      isAudioSource = /^audio\//.test(selected.type)
        || (AUDIO_ONLY_EXT.test(selected.name) && !/^video\//.test(selected.type));
      previewUrl = URL.createObjectURL(selected);
      mediaEl = h(isAudioSource ? 'audio' : 'video', {
        controls: true,
        preload: 'metadata',
        playsinline: true,
        style: isAudioSource
          ? { width: '100%', display: 'block' }
          : {
            width: '100%', maxHeight: '340px', display: 'block', background: '#000',
            borderRadius: 'var(--radius-sm)',
          },
      });
      mediaEl.addEventListener('loadedmetadata', () => {
        if (destroyed || file !== selected || !mediaEl) return;
        mediaDuration = Number.isFinite(mediaEl.duration) && mediaEl.duration > 0 ? mediaEl.duration : null;
        durationInfo.textContent = mediaDuration
          ? `Durée du fichier : ${formatTimestamp(mediaDuration)} — ${RANGE_HELP}`
          : `Durée indisponible — ${RANGE_HELP}`;
        renderTimeline();
      });
      mediaEl.addEventListener('durationchange', () => {
        if (destroyed || file !== selected || !mediaEl) return;
        if (Number.isFinite(mediaEl.duration) && mediaEl.duration > 0) mediaDuration = mediaEl.duration;
        renderTimeline();
      });
      mediaEl.addEventListener('timeupdate', () => {
        if (!mediaEl) return;
        if (previewStopAt !== null && mediaEl.currentTime >= previewStopAt - 0.02) {
          const stopAt = previewStopAt;
          previewStopAt = null;
          mediaEl.pause();
          try { mediaEl.currentTime = stopAt; } catch (err) { /* ignore */ }
        }
        updatePlayhead();
      });
      mediaEl.addEventListener('seeked', () => updatePlayhead());
      mediaEl.addEventListener('error', () => {
        if (file === selected) {
          durationInfo.textContent = `Aperçu indisponible pour ce format — tu peux quand même découper en saisissant les temps. ${RANGE_HELP}`;
        }
      });
      mediaHost.replaceChildren(mediaEl);
      mediaEl.src = previewUrl;
      const token = ++waveformToken;
      loadWaveform(selected, token);
      renderTimeline();
    }

    function updatePlayhead(time) {
      const current = Number.isFinite(time) ? time : (mediaEl ? mediaEl.currentTime : 0);
      const pct = mediaDuration ? Math.min(100, Math.max(0, current / mediaDuration * 100)) : 0;
      playhead.style.left = `${pct}%`;
      positionLabel.textContent = `Position : ${formatTimestamp(Number.isFinite(current) ? current : 0)}`;
      endLabel.textContent = formatTimestamp(mediaDuration || 0);
    }

    function seekTo(seconds) {
      if (!mediaEl || !mediaDuration) return;
      const t = Math.min(Math.max(seconds, 0), mediaDuration);
      try { mediaEl.currentTime = t; } catch (err) { /* ignore */ }
      updatePlayhead(t);
    }

    function ratioFromClientX(clientX) {
      const rect = timeline.getBoundingClientRect();
      return Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
    }

    /* ---------- timeline : déplacement du curseur ---------- */
    timeline.addEventListener('pointerdown', (event) => {
      if (busy || !mediaEl || !mediaDuration) return;
      event.preventDefault();
      previewStopAt = null;
      scrubbing = true;
      try { timeline.setPointerCapture(event.pointerId); } catch (err) { /* ignore */ }
      seekTo(ratioFromClientX(event.clientX) * mediaDuration);
    });
    timeline.addEventListener('pointermove', (event) => {
      if (!scrubbing || !mediaDuration) return;
      seekTo(ratioFromClientX(event.clientX) * mediaDuration);
    });
    const stopScrub = (event) => {
      if (!scrubbing) return;
      scrubbing = false;
      try { timeline.releasePointerCapture(event.pointerId); } catch (err) { /* ignore */ }
    };
    timeline.addEventListener('pointerup', stopScrub);
    timeline.addEventListener('pointercancel', stopScrub);

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => drawWaveform());
      resizeObserver.observe(timeline);
    }

    /* ---------- sections ---------- */
    function beginHandleDrag(event, entry, which) {
      if (busy || !mediaEl || !mediaDuration) return;
      event.preventDefault();
      event.stopPropagation();
      previewStopAt = null;
      const handle = event.currentTarget;
      try { handle.setPointerCapture(event.pointerId); } catch (err) { /* ignore */ }
      const apply = (ev) => {
        const raw = ratioFromClientX(ev.clientX) * mediaDuration;
        const gap = Math.min(MIN_GAP, mediaDuration);
        const curStart = entry.start === null ? 0 : entry.start;
        const curEnd = entry.end === null ? mediaDuration : entry.end;
        let t;
        if (which === 'start') {
          const upper = Math.max(0, Math.min(mediaDuration, (Number.isFinite(curEnd) ? curEnd : mediaDuration) - gap));
          t = Math.min(Math.max(raw, 0), upper);
          entry.start = t;
          entry.startInput.value = formatTimestamp(t);
        } else {
          const lower = Math.min(mediaDuration, Math.max(0, (Number.isFinite(curStart) ? curStart : 0) + gap));
          t = Math.min(Math.max(raw, lower), mediaDuration);
          entry.end = t;
          entry.endInput.value = formatTimestamp(t);
        }
        renderTimeline();
        seekTo(t);
      };
      apply(event);
      const move = (ev) => {
        if (ev.pointerId === event.pointerId) apply(ev);
      };
      const stop = (ev) => {
        if (ev.pointerId !== event.pointerId) return;
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', stop);
        handle.removeEventListener('pointercancel', stop);
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', stop);
      handle.addEventListener('pointercancel', stop);
    }

    function previewSection(entry) {
      if (!mediaEl || !mediaDuration) {
        toast('Aperçu indisponible pour ce fichier.', 'info');
        return;
      }
      const index = rows.indexOf(entry);
      const start = entry.start === null ? 0 : entry.start;
      const end = entry.end === null ? mediaDuration : entry.end;
      if (!Number.isFinite(start) || !Number.isFinite(end)) {
        toast(`Section ${index + 1} : heure invalide.`, 'info');
        return;
      }
      if (end <= start) {
        toast(`Section ${index + 1} : la fin doit être après le début.`, 'info');
        return;
      }
      const startClamped = Math.min(Math.max(start, 0), mediaDuration);
      const endClamped = Math.min(Math.max(end, 0), mediaDuration);
      if (endClamped <= startClamped) {
        toast(`Section ${index + 1} : plage en dehors de la durée du fichier.`, 'info');
        return;
      }
      previewStopAt = endClamped;
      try { mediaEl.currentTime = startClamped; } catch (err) { /* ignore */ }
      updatePlayhead(startClamped);
      mediaEl.play().catch((err) => {
        previewStopAt = null;
        console.warn(err);
        toast('Lecture impossible (format non pris en charge par le navigateur).', 'info', 4000);
      });
    }

    function addSection() {
      if (busy) return null;
      const rowId = nextRowId++;
      const startInput = h('input', {
        type: 'text', inputmode: 'decimal', placeholder: 'ex. 0:30',
        spellcheck: false, autocomplete: 'off',
      });
      const endInput = h('input', {
        type: 'text', inputmode: 'decimal', placeholder: 'ex. 1:45',
        spellcheck: false, autocomplete: 'off',
      });
      const badgeLabel = h('div', {
        style: { fontSize: '12px', fontWeight: '600', color: 'var(--muted)' },
        text: 'Section',
      });
      const rangeText = h('div', {
        style: {
          fontSize: '11px', fontWeight: '400', color: 'var(--faint)',
          whiteSpace: 'nowrap',
        },
        text: '',
      });
      const badgeWrap = h('div', { style: { minWidth: '104px', paddingBottom: '9px' } },
        badgeLabel, rangeText);
      const removeBtn = miniButton('trash', 'Supprimer la section', () => removeSection(rowId), 'danger');
      const previewBtn = h('button', {
        type: 'button', class: 'btn sm', title: 'Écouter / voir cet extrait',
        onclick: () => previewSection(entry),
      }, iconEl('play', 14), h('span', { text: 'Aperçu' }));
      const row = h('div', {
        class: 'cut-section',
        style: {
          display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'flex-end',
          padding: '12px', border: '1px solid var(--border)',
          borderRadius: 'var(--radius-sm)', background: 'var(--panel-2)',
        },
      },
        badgeWrap,
        h('div', { class: 'field', style: { flex: '1 1 140px' } },
          h('label', { text: 'Début' }), startInput),
        h('div', { class: 'field', style: { flex: '1 1 140px' } },
          h('label', { text: 'Fin' }), endInput),
        h('div', { style: { display: 'flex', gap: '6px', alignItems: 'center', paddingBottom: '2px' } },
          previewBtn, removeBtn),
      );

      const band = h('div', {
        class: 'cut-band',
        style: {
          position: 'absolute', borderRadius: '4px', border: '1px solid transparent',
          overflow: 'hidden', fontSize: '10px', fontWeight: '700', lineHeight: '1',
          display: 'flex', alignItems: 'center', paddingLeft: '5px',
          boxSizing: 'border-box', cursor: 'pointer', zIndex: 3, userSelect: 'none',
        },
      });
      band.addEventListener('pointerdown', (event) => {
        if (busy || !mediaDuration) return;
        event.stopPropagation();
        previewStopAt = null;
        seekTo(entry.start === null ? 0 : entry.start);
      });

      const makeHandle = (which, title) => {
        const handle = h('div', {
          class: 'cut-handle',
          title,
          style: {
            position: 'absolute', width: '16px', marginLeft: '-8px',
            display: 'grid', placeItems: 'center', cursor: 'ew-resize',
            zIndex: 6, touchAction: 'none',
          },
        }, h('span', {
          style: {
            display: 'block', width: '6px', height: '16px', borderRadius: '3px',
            background: 'currentColor', boxShadow: '0 0 0 1px rgba(0, 0, 0, .45)',
          },
        }));
        handle.addEventListener('pointerdown', (event) => beginHandleDrag(event, entry, which));
        return handle;
      };
      const startHandle = makeHandle('start', 'Glisser le début de la section');
      const endHandle = makeHandle('end', 'Glisser la fin de la section');

      const entry = {
        id: rowId, row, startInput, endInput, badgeLabel, rangeText,
        previewBtn, removeBtn, band, startHandle, endHandle,
        start: null, end: null,
      };

      startInput.addEventListener('input', () => {
        const value = parseTimestamp(startInput.value);
        if (!Number.isNaN(value)) {
          entry.start = value;
          renderTimeline();
        }
      });
      endInput.addEventListener('input', () => {
        const value = parseTimestamp(endInput.value);
        if (!Number.isNaN(value)) {
          entry.end = value;
          renderTimeline();
        }
      });
      const normalizeField = (input, key) => () => {
        const value = parseTimestamp(input.value);
        if (Number.isNaN(value)) return;
        entry[key] = value;
        if (value !== null) input.value = formatTimestamp(value);
        renderTimeline();
      };
      startInput.addEventListener('blur', normalizeField(startInput, 'start'));
      endInput.addEventListener('blur', normalizeField(endInput, 'end'));

      timeline.append(band, startHandle, endHandle);
      rows.push(entry);
      sectionsBox.append(row);
      renderTimeline();
      return entry;
    }

    function removeSection(rowId) {
      if (busy || rows.length <= 1) return;
      const index = rows.findIndex((entry) => entry.id === rowId);
      if (index < 0) return;
      const [entry] = rows.splice(index, 1);
      entry.row.remove();
      entry.band.remove();
      entry.startHandle.remove();
      entry.endHandle.remove();
      renderTimeline();
    }

    function clearSections() {
      for (const entry of rows) {
        entry.row.remove();
        entry.band.remove();
        entry.startHandle.remove();
        entry.endHandle.remove();
      }
      rows = [];
    }

    function renderTimeline() {
      const height = TRACK_TOP + Math.max(1, rows.length) * LANE_H + 8;
      timeline.style.height = `${height}px`;
      const dur = mediaDuration && Number.isFinite(mediaDuration) && mediaDuration > 0 ? mediaDuration : 0;
      timeline.classList.toggle('disabled', !dur);
      timeline.style.cursor = dur && mediaEl ? 'pointer' : 'default';
      rows.forEach((entry, index) => {
        const palette = colorFor(index);
        entry.badgeLabel.textContent = `Section ${index + 1}`;
        const rawStart = entry.start === null ? 0 : entry.start;
        const rawEnd = entry.end === null ? (dur || null) : entry.end;
        const laneTop = TRACK_TOP + index * LANE_H;
        const valid = Number.isFinite(rawStart) && Number.isFinite(rawEnd) && rawEnd > rawStart && rawStart >= 0;
        const s = dur ? Math.min(Math.max(Number.isFinite(rawStart) ? rawStart : 0, 0), dur) : 0;
        const e = dur ? Math.min(Math.max(Number.isFinite(rawEnd) ? rawEnd : 0, 0), dur) : 0;
        const leftVal = Math.min(s, e);
        const widthVal = Math.max(0, Math.abs(e - s));
        entry.band.style.left = dur ? `${leftVal / dur * 100}%` : '0%';
        entry.band.style.width = dur ? `${widthVal / dur * 100}%` : '0%';
        entry.band.style.top = `${laneTop + 2}px`;
        entry.band.style.height = `${LANE_H - 4}px`;
        entry.band.style.background = palette.band;
        entry.band.style.borderColor = palette.border;
        entry.band.style.color = palette.text;
        entry.band.textContent = `#${index + 1}`;
        for (const [handle, value] of [[entry.startHandle, s], [entry.endHandle, e]]) {
          const pct = dur ? value / dur * 100 : 0;
          handle.style.left = dur ? `clamp(8px, ${pct}%, calc(100% - 8px))` : '8px';
          handle.style.top = `${laneTop + 2}px`;
          handle.style.height = `${LANE_H - 4}px`;
          handle.style.color = palette.solid;
          handle.style.display = dur ? 'grid' : 'none';
        }
        if (valid) {
          entry.rangeText.textContent = `${formatTimestamp(rawStart)} → ${formatTimestamp(rawEnd)} (${formatTimestamp(rawEnd - rawStart)})`;
        } else {
          entry.rangeText.textContent = 'Plage invalide';
        }
        entry.previewBtn.disabled = busy || !dur || !valid;
        entry.removeBtn.disabled = busy || rows.length <= 1;
        entry.startInput.disabled = busy;
        entry.endInput.disabled = busy;
      });
      addBtn.disabled = busy;
      updatePlayhead();
      drawWaveform();
    }

    /* ---------- fichiers ---------- */
    function setFile(selected) {
      if (!selected) return;
      if (!MEDIA_EXT.test(selected.name) && !/^(audio|video)\//.test(selected.type)) {
        toast('Choisis un fichier audio ou vidéo.', 'info');
        return;
      }
      file = selected;
      clearSections();
      addSection();
      setupMedia(selected);
      resultPanel.hidden = true;
      resultList.replaceChildren();
      statusPanel.hidden = true;
      logPre.hidden = true;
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
          thumb: h('span', { class: 'file-thumb', html: iconEl('scissors', 18).innerHTML }),
          actions: miniButton('trash', 'Retirer', () => {
            file = null;
            releasePreview();
            clearSections();
            mediaHost.replaceChildren();
            durationInfo.textContent = RANGE_HELP;
            resultPanel.hidden = true;
            resultList.replaceChildren();
            statusPanel.hidden = true;
            logPre.hidden = true;
            renderTimeline();
            refresh();
          }, 'danger'),
        }));
      }
    }

    function setBusy(value) {
      busy = value;
      runBtn.disabled = value;
      runLabel.textContent = value ? 'Découpage…' : 'Découper';
      renderTimeline();
    }

    function renderJob(job) {
      progress.set(Number(job.progress) || 0, job.message || 'Découpage en cours…');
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
          h('span', { class: 'file-thumb', html: iconEl('scissors', 18).innerHTML }),
          h('div', { class: 'file-meta' },
            h('span', { class: 'file-name', text: entry.name, title: entry.name }),
            h('span', { class: 'file-sub', text: formatBytes(entry.size) }),
          ),
          h('div', { class: 'file-actions' }, link),
        );
      }));
      resultPanel.hidden = files.length === 0;
    }

    function collectSegments() {
      const segments = [];
      rows.forEach((entry, index) => {
        const label = `Section ${index + 1}`;
        const start = parseTimestamp(entry.startInput.value);
        const end = parseTimestamp(entry.endInput.value);
        if (Number.isNaN(start) || Number.isNaN(end)) {
          throw new Error(`${label} : heure invalide (utilise 90, 1:30 ou 01:02:03).`);
        }
        if (start === null && end === null) {
          throw new Error(`${label} : indique un début ou une fin.`);
        }
        if (end !== null && end <= 0) {
          throw new Error(`${label} : la fin doit être supérieure à 0.`);
        }
        if (start !== null && end !== null && end <= start) {
          throw new Error(`${label} : la fin doit être après le début.`);
        }
        segments.push({ start, end });
      });
      return segments;
    }

    async function run() {
      if (busy || !file) return;
      let segments;
      try {
        segments = collectSegments();
      } catch (err) {
        toast(err.message, 'info', 5000);
        return;
      }
      if (mediaEl) mediaEl.pause();
      setBusy(true);
      resultPanel.hidden = true;
      resultList.replaceChildren();
      logPre.hidden = true;
      statusPanel.hidden = false;
      progress.set(0, 'Envoi du fichier…');
      try {
        const job = await uploadJob(
          `/api/media/cut?segments=${encodeURIComponent(JSON.stringify(segments))}`,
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
            const count = files.length;
            toast(count > 1 ? `${count} extraits créés !` : 'Extrait créé !', 'ok');
            if (count === 1) triggerDownload(files[0]);
          },
          onError: (err) => {
            setBusy(false);
            progress.set(0, err.message || 'Le découpage a échoué.');
            toast(err.message || 'Le découpage a échoué.', 'error', 6000);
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
      if (resizeObserver) resizeObserver.disconnect();
      releasePreview();
      if (stopWatch) stopWatch();
    };
  },
};
