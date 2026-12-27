export const RANGE_HELP = 'Début et fin facultatifs — formats : 90 (secondes), 1:30 (min:sec) ou 01:02:03 (h:min:sec).';

/** Convertit une position (secondes, min:sec ou h:min:sec) en secondes, ou null si vide, NaN si invalide. */
export function parseTimestamp(value) {
  const text = String(value || '').trim().replace(',', '.');
  if (!text) return null;
  if (/^\d+(\.\d+)?$/.test(text)) return Number(text);
  let match = text.match(/^(\d+):(\d{1,2}(?:\.\d+)?)$/);
  if (match) {
    const seconds = Number(match[2]);
    if (seconds >= 60) return NaN;
    return Number(match[1]) * 60 + seconds;
  }
  match = text.match(/^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/);
  if (match) {
    const minutes = Number(match[2]);
    const seconds = Number(match[3]);
    if (minutes >= 60 || seconds >= 60) return NaN;
    return Number(match[1]) * 3600 + minutes * 60 + seconds;
  }
  return NaN;
}

export function formatTimestamp(seconds) {
  if (!Number.isFinite(seconds)) return '';
  const total = Math.max(0, Math.round(seconds * 10) / 10);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const secsText = Number.isInteger(secs) ? String(secs).padStart(2, '0') : secs.toFixed(1).padStart(4, '0');
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${secsText}`
    : `${minutes}:${secsText}`;
}

/** Construit les paramètres start/end validés, ou { error } si la plage est invalide. */
export function buildRangeParams(startRaw, endRaw) {
  const start = parseTimestamp(startRaw);
  const end = parseTimestamp(endRaw);
  if (Number.isNaN(start) || Number.isNaN(end)) {
    return { error: 'Heure invalide : utilise 90, 1:30 ou 01:02:03.' };
  }
  if (end !== null && end <= 0) return { error: 'La fin doit être supérieure à 0.' };
  if (start !== null && end !== null && end <= start) return { error: 'La fin doit être après le début.' };
  const params = new URLSearchParams();
  if (start !== null) params.set('start', String(start));
  if (end !== null) params.set('end', String(end));
  return { params, start, end };
}
