/* Rendu de PDF côté navigateur avec pdf.js (miniatures, export images). */
const pdfjsLib = window.pdfjsLib;
if (!pdfjsLib) throw new Error('pdf.js introuvable');

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('../../vendor/pdf.worker.min.js', import.meta.url).href;

/** Ouvre un PDF depuis un Uint8Array (le buffer source n'est pas consommé). */
export async function openDocument(bytes) {
  const copy = bytes instanceof Uint8Array ? bytes.slice(0) : new Uint8Array(bytes);
  try {
    return await pdfjsLib.getDocument({
      data: copy,
      isEvalSupported: false,
      disableAutoFetch: true,
      disableStream: true,
    }).promise;
  } catch (err) {
    if (err?.name === 'PasswordException') {
      throw new Error('PDF protégé par mot de passe : impossible de l’ouvrir ici.');
    }
    throw new Error('Impossible de lire ce PDF (fichier corrompu ou non pris en charge).');
  }
}

export async function pageViewport(doc, pageNumber, scale = 1) {
  const page = await doc.getPage(pageNumber);
  return page.getViewport({ scale });
}

/**
 * Rend une page dans un canvas.
 * @param {object} doc document pdf.js
 * @param {number} pageNumber 1-based
 * @param {number} scale échelle de rendu
 */
export async function renderPage(doc, pageNumber, scale = 1) {
  const page = await doc.getPage(pageNumber);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const context = canvas.getContext('2d', { alpha: false });
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: context, viewport }).promise;
  return canvas;
}

/** Rend une page et renvoie un blob image. */
export async function pageToBlob(doc, pageNumber, { scale = 2, type = 'image/png', quality = 0.92 } = {}) {
  const canvas = await renderPage(doc, pageNumber, scale);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Échec de la génération de l’image'));
    }, type, quality);
  });
}

/** Rend une page en data URL (miniature mise en cache par l'appelant). */
export async function pageToDataURL(doc, pageNumber, maxWidth = 190) {
  const base = await pageViewport(doc, pageNumber, 1);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const scale = Math.max(0.12, Math.min(2, (maxWidth / base.width) * dpr));
  const canvas = await renderPage(doc, pageNumber, scale);
  return canvas.toDataURL('image/jpeg', 0.82);
}

/** Informations de base sur les pages (dimensions en points). */
export async function pageSizes(doc) {
  const sizes = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const viewport = await pageViewport(doc, n, 1);
    sizes.push({ width: viewport.width, height: viewport.height });
  }
  return sizes;
}
