/* Manipulation PDF avec pdf-lib : assemblage, extraction, images -> PDF. */
const { PDFDocument, degrees } = window.PDFLib;
if (!PDFDocument) throw new Error('pdf-lib introuvable');

const A4 = [595.28, 841.89];
const LETTER = [612, 792];

const norm = (angle) => ((angle % 360) + 360) % 360;

async function loadSource(bytes) {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (err) {
    const name = err?.constructor?.name || '';
    if (name.includes('Encrypted') || /encrypt/i.test(err?.message || '')) {
      throw new Error('PDF protégé par mot de passe : retire la protection avant de continuer.');
    }
    throw new Error('PDF illisible ou corrompu : impossible de le charger.');
  }
}

/**
 * Assemble un nouveau PDF à partir d'une liste ordonnée de pages.
 * Item : { bytes, pageIndex, rotation } ou { blank:true, width, height, rotation }
 */
export async function composePdf(items, { title = 'Document', producer = 'File Forge' } = {}) {
  if (!items.length) throw new Error('Aucune page à générer');
  const out = await PDFDocument.create();
  const cache = new Map();

  for (const item of items) {
    if (item.blank) {
      const page = out.addPage([item.width || A4[0], item.height || A4[1]]);
      page.setRotation(degrees(norm(item.rotation || 0)));
      continue;
    }
    let source = cache.get(item.bytes);
    if (!source) {
      source = await loadSource(item.bytes);
      cache.set(item.bytes, source);
    }
    const [copied] = await out.copyPages(source, [item.pageIndex]);
    const base = copied.getRotation().angle || 0;
    copied.setRotation(degrees(norm(base + (item.rotation || 0))));
    out.addPage(copied);
  }

  out.setTitle(title);
  out.setProducer(producer);
  out.setCreator(producer);
  out.setCreationDate(new Date());
  out.setModificationDate(new Date());
  return out.save();
}

/** Extrait une liste d'index de pages (0-based) vers un nouveau PDF. */
export async function extractPages(bytes, indices, title = 'Extraction') {
  return composePdf(indices.map((pageIndex) => ({ bytes, pageIndex })), { title });
}

export async function pdfPageCount(bytes) {
  const doc = await loadSource(bytes);
  return doc.getPageCount();
}

/** Convertit une image (tout format lisible par le navigateur) en PNG. */
async function rasterize(file) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext('2d');
  context.drawImage(bitmap, 0, 0);
  bitmap.close?.();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error(`Image illisible : ${file.name}`);
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Crée un PDF à partir d'images.
 * items : { file, bytes, type, name }
 * options : { pageSize: 'a4'|'letter'|'fit', margin: points, orientation: 'auto'|'portrait'|'landscape' }
 */
export async function imagesToPdf(items, { pageSize = 'a4', margin = 0, orientation = 'auto' } = {}) {
  if (!items.length) throw new Error('Ajoute au moins une image');
  const doc = await PDFDocument.create();

  for (const item of items) {
    const type = (item.type || '').toLowerCase();
    let image = null;
    try {
      if (type === 'image/png') image = await doc.embedPng(item.bytes);
      else if (type === 'image/jpeg' || type === 'image/jpg') image = await doc.embedJpg(item.bytes);
    } catch {
      image = null; // JPEG exotique (CMYK…) : on passe par le canvas
    }
    if (!image) image = await doc.embedPng(await rasterize(item.file));

    const iw = image.width;
    const ih = image.height;
    let width;
    let height;

    if (pageSize === 'fit') {
      width = iw * 0.75;
      height = ih * 0.75;
    } else {
      const base = pageSize === 'letter' ? LETTER : A4;
      const landscape = orientation === 'landscape' || (orientation === 'auto' && iw > ih);
      width = landscape ? base[1] : base[0];
      height = landscape ? base[0] : base[1];
    }

    const page = doc.addPage([width, height]);
    const availW = Math.max(1, width - margin * 2);
    const availH = Math.max(1, height - margin * 2);
    const scale = Math.min(availW / iw, availH / ih);
    const drawW = iw * scale;
    const drawH = ih * scale;
    page.drawImage(image, {
      x: (width - drawW) / 2,
      y: (height - drawH) / 2,
      width: drawW,
      height: drawH,
    });
  }

  doc.setTitle('Images');
  doc.setProducer('File Forge');
  doc.setCreator('File Forge');
  doc.setCreationDate(new Date());
  return doc.save();
}
