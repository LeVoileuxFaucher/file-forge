/** Suivi des tâches exécutées par le serveur local File Forge. */

export async function startJsonJob(url, payload) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const job = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(job.error || `Erreur serveur (${response.status})`);
  return job;
}

export async function uploadJob(url, file) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'X-File-Name': encodeURIComponent(file.name) },
    body: file,
  });
  const job = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(job.error || `Erreur serveur (${response.status})`);
  return job;
}

export function watchJob(jobId, { onUpdate, onDone, onError }) {
  let stopped = false;
  let timer = null;

  async function tick() {
    if (stopped) return;
    try {
      const response = await fetch(`/api/media/job/${jobId}`, { cache: 'no-store' });
      const job = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(job.error || `Erreur serveur (${response.status})`);
      if (stopped) return;
      if (onUpdate) onUpdate(job);
      if (job.status === 'done') {
        if (onDone) onDone(job);
        return;
      }
      if (job.status === 'error') {
        if (onError) onError(new Error(job.error || "L'opération a échoué."), job);
        return;
      }
      timer = setTimeout(tick, 600);
    } catch (err) {
      if (!stopped && onError) onError(err);
    }
  }

  tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}

export function triggerDownload(file) {
  const link = document.createElement('a');
  link.href = `${file.url}?download=1`;
  link.download = file.name;
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  link.remove();
}
