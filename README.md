# File Forge

Boîte à outils locale pour convertir et modifier des fichiers, directement dans le navigateur.
Aucun fichier n'est envoyé sur Internet : tout le traitement se fait sur la machine.

Premier module livré : **PDF**. L'architecture est prévue pour accueillir ensuite Images, Audio & vidéo, Documents, etc.

## Prérequis

- **Python 3** — `pywin32` et `PyMuPDF` pour les conversions Word/Excel/PowerPoint → PDF et Markdown/HTML → PDF.
- **FFmpeg** dans le `PATH` pour les conversions audio/vidéo et les téléchargements.
- `yt-dlp` et `spotdl` (`pip install yt-dlp spotdl`) pour les téléchargements YouTube et Spotify.
- **Microsoft Office** (facultatif) pour la conversion bureautique → PDF.

Les outils PDF et Images fonctionnent entièrement dans le navigateur, sans dépendance supplémentaire.

## Lancer l'application

Lance **`start.vbs`**, **`start.bat`** ou **`launcher.pyw`** : le serveur local démarre en arrière-plan, sans fenêtre console, et le navigateur s'ouvre sur `http://localhost:8765/` dès que le port est prêt (en moins d'une seconde).
Si File Forge tourne déjà, relancer le lanceur ouvre simplement un nouvel onglet.

> Ne pas ouvrir `index.html` par double-clic : les modules ES et le worker pdf.js nécessitent `http://`.
> Pour arrêter le serveur : Gestionnaire des tâches → mettre fin au processus `pythonw.exe` (ou `python.exe` s'il a été lancé avec `py server.py`).

## Outils PDF disponibles

| Outil | Ce qu'il fait |
|---|---|
| **Fusionner des PDF** | Combine plusieurs PDF dans l'ordre choisi (glisser-déposer pour réordonner). |
| **Organiser les pages** | Miniatures de toutes les pages : sélection multiple, suppression, rotation 90°, réordonnancement par glisser-déposer, insertion de pages vierges ou d'un autre PDF, annuler/rétablir (Ctrl+Z / Ctrl+Shift+Z), export. |
| **Extraire / Découper** | Plages de pages (`1-3, 5, 8-`) → un seul PDF, un PDF par plage ou un PDF par page (ZIP si plusieurs fichiers). |
| **PDF → Images** | PNG ou JPEG, 96 / 150 / 300 DPI, qualité JPEG réglable, sélection de pages ; ZIP si plusieurs images. |
| **Images → PDF** | Lot d'images (PNG, JPEG, WebP, GIF, BMP…) → un PDF ; ordre modifiable, format A4 / Letter / ajusté, orientation, marges. |

## Outils Images disponibles

| Outil | Ce qu'il fait |
|---|---|
| **Convertir & compresser** | Convertit un lot d'images en PNG, JPEG ou WebP, avec qualité et dimensions maximales réglables (ZIP si plusieurs fichiers). |
| **Ajouter un filigrane** | Ajoute un filigrane texte personnalisable (position, taille, opacité, couleur) à un lot d'images (ZIP si plusieurs fichiers). |

## Outils Audio & vidéo disponibles

| Outil | Ce qu'il fait |
|---|---|
| **Télécharger YouTube & Spotify** | Télécharge directement un audio YouTube en MP3, une vidéo YouTube en MP4, ou un morceau/playlist Spotify en MP3. Exécuté en local par `server.py` via `yt-dlp`, `spotdl` et FFmpeg. |
| **Convertir l'audio** | Convertit un fichier audio ou extrait la piste audio d'une vidéo en MP3, WAV, OGG, FLAC ou M4A via FFmpeg, avec début et fin réglables pour ne garder qu'un extrait. |
| **Découper** | Découpe un fichier audio ou vidéo en plusieurs extraits : lecteur intégré (vidéo ou audio avec waveform), timeline avec curseur de lecture et poignées glissables pour chaque section, bouton « Aperçu » par section et saisie manuelle des temps. Chaque section donne un fichier séparé (MP4 pour la vidéo, même format pour l'audio) via FFmpeg. |
| **Convertir la vidéo** | Convertit une vidéo en MP4, WebM ou GIF animé via FFmpeg. |

## Outils Documents disponibles

| Outil | Ce qu'il fait |
|---|---|
| **Bureautique → PDF** | Convertit un document Word, un classeur Excel ou une présentation PowerPoint en PDF via Microsoft Office installé sur la machine. |
| **Markdown & HTML** | Convertit Markdown en HTML ou PDF, et HTML en Markdown ou PDF (PDF généré localement avec PyMuPDF). |

Limites connues : les PDF protégés par mot de passe sont refusés (message explicite) ; la compression avancée de PDF et l'édition de texte ne sont pas encore là (voir feuille de route).

## Structure du projet

```text
file-forge/
├─ index.html              page unique (charge les libs vendor + app.js)
├─ launcher.pyw            lanceur sans console (serveur + ouverture du navigateur)
├─ start.vbs               lancement silencieux via WScript
├─ start.bat               lancement rapide (sa fenêtre se ferme immédiatement)
├─ server.py               serveur local Python (fichiers statiques + API téléchargements média)
├─ assets/styles.css       thème sombre et styles de l'interface
├─ vendor/                 bibliothèques prêtes à l'emploi (hors ligne)
│  ├─ pdf-lib.min.js       manipulation PDF (fusion, copie de pages, images → PDF)
│  ├─ pdf.min.js           rendu/lecture PDF (miniatures, export images)
│  ├─ pdf.worker.min.js    worker pdf.js
│  └─ fflate.min.js        création de fichiers ZIP
└─ src/
   ├─ app.js               routage par hash, navigation, page d'accueil
   ├─ core/                briques communes
   │  ├─ dom.js            h(), toasts, téléchargements, plages de pages, tri drag & drop, ZIP
   │  ├─ icons.js          icônes SVG
   │  ├─ ui.js             dropzone, barre de progression, lignes de fichiers, hint
   │  ├─ pdf-engine.js     assemblage PDF avec pdf-lib
   │  └─ pdf-render.js     rendu des pages avec pdf.js
   └─ modules/
      ├─ registry.js       liste des catégories et outils (= sommaire de l'app)
      ├─ pdf/              les 5 outils PDF
      │  ├─ merge.js
      │  ├─ organize.js
      │  ├─ split.js
      │  ├─ to-images.js
      │  └─ from-images.js
      ├─ images/           conversion et filigrane d'images
      │  ├─ convert.js
      │  └─ watermark.js
      ├─ media/            téléchargement et conversion audio/vidéo
      │  ├─ download.js
      │  ├─ audio.js
      │  ├─ cut.js
      │  ├─ time-range.js
      │  └─ video.js
      └─ docs/             bureautique et Markdown/HTML
         ├─ office.js
         └─ markdown.js
```

## Ajouter un outil ou un module

1. Créer un fichier dans `src/modules/<catégorie>/<outil>.js` exportant par défaut :

   ```js
   export default {
     id: 'mon-outil',
     name: 'Nom affiché',
     short: 'Nom court (menu)',
     icon: 'image',            // clé de src/core/icons.js
     description: '…',
     render(root) {
       // construire l'interface dans root
       return () => { /* nettoyage optionnel */ };
     },
   };
   ```

2. L'ajouter dans `src/modules/registry.js` (catégorie existante ou nouvelle).
3. C'est tout : la navigation latérale, la page d'accueil et le routage `#/<catégorie>/<outil>` se mettent à jour seuls.

Un outil marqué `soon: true` apparaît en « bientôt » dans le menu et l'accueil.

## Feuille de route

- **PDF (suite)** : insérer des images dans un PDF existant, filigrane/numérotation, compression, métadonnées, formulaires.
- **Images** : conversion PNG/JPEG/WebP/AVIF, redimensionnement, compression, filigrane, rognage.
- **Audio & vidéo** : conversion de formats, extraction audio (nécessitera un moteur local type FFmpeg).
- **Documents** : Word/Excel/PowerPoint → PDF, Markdown ↔ HTML → PDF.

## Notes techniques

- Aucun build, aucun `npm install` : les dépendances sont des fichiers statiques dans `vendor/`.
- `launcher.pyw` lie le port `127.0.0.1:8765` puis ouvre le navigateur immédiatement (sans délai artificiel) ; relancé alors que le serveur tourne, il se contente d'ouvrir un onglet.
- `pdf-lib` 1.17.1, `pdf.js` 3.11.174, `fflate` 0.8.2.
- Les miniatures de l'organiseur sont générées à la demande (IntersectionObserver) et mises en cache.
- Les PDF protégés par mot de passe sont détectés et signalés sans plantage.
