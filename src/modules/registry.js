import merge from './pdf/merge.js';
import organize from './pdf/organize.js';
import split from './pdf/split.js';
import toImages from './pdf/to-images.js';
import fromImages from './pdf/from-images.js';
import convert from './images/convert.js';
import watermark from './images/watermark.js';
import download from './media/download.js';
import audio from './media/audio.js?v=6';
import cut from './media/cut.js?v=6';
import video from './media/video.js';
import office from './docs/office.js';
import markdown from './docs/markdown.js';

/**
 * Registre des modules. Pour ajouter une brique :
 *  1. créer le fichier du module (même contrat que les outils PDF),
 *  2. l'ajouter dans la catégorie correspondante ci-dessous.
 * Aucune autre modification n'est nécessaire : la navigation et l'accueil
 * sont générés à partir de cette liste.
 */
export const CATEGORIES = [
  {
    id: 'pdf',
    name: 'PDF',
    icon: 'file',
    tools: [merge, organize, split, toImages, fromImages],
  },
  {
    id: 'images',
    name: 'Images',
    icon: 'image',
    tools: [convert, watermark],
  },
  {
    id: 'media',
    name: 'Audio & vidéo',
    icon: 'layers',
    tools: [download, audio, cut, video],
  },
  {
    id: 'docs',
    name: 'Documents',
    icon: 'file',
    tools: [office, markdown],
  },
];

export function findTool(categoryId, toolId) {
  const category = CATEGORIES.find((entry) => entry.id === categoryId);
  const tool = category?.tools.find((entry) => entry.id === toolId);
  return { category, tool };
}
