#!/usr/bin/env python3
"""Serveur local File Forge + exécution des conversions et téléchargements."""

import errno
import json
import math
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import uuid
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlsplit

ROOT = Path(__file__).resolve().parent
DOWNLOADS = ROOT / "downloads"
PORT = int(os.environ.get("PORT", "8765"))
ALLOWED_ORIGINS = {
    f"http://localhost:{PORT}",
    f"http://127.0.0.1:{PORT}",
}

YOUTUBE_HOSTS = {"youtube.com", "youtu.be"}
SPOTIFY_HOSTS = {"spotify.com"}
FORMATS = {"yt-mp3", "yt-mp4", "spotify"}
AUDIO_FORMATS = {"mp3", "wav", "ogg", "flac", "m4a"}
AUDIO_BITRATES = {"96", "128", "192", "256", "320"}
VIDEO_FORMATS = {"mp4", "webm", "gif"}
VIDEO_INPUT_EXTS = {".mp4", ".webm", ".mkv", ".avi", ".mov", ".m4v", ".ts", ".flv", ".wmv", ".mpg", ".mpeg", ".3gp", ".ogv"}
AUDIO_INPUT_EXTS = {".mp3", ".wav", ".ogg", ".flac", ".m4a", ".aac", ".opus", ".wma"}
AUDIO_CODECS = {
    ".mp3": ["-c:a", "libmp3lame", "-b:a", "192k"],
    ".wav": ["-c:a", "pcm_s16le"],
    ".ogg": ["-c:a", "libvorbis", "-q:a", "5"],
    ".flac": ["-c:a", "flac"],
    ".m4a": ["-c:a", "aac", "-b:a", "192k"],
    ".aac": ["-c:a", "aac", "-b:a", "192k"],
    ".opus": ["-c:a", "libopus", "-b:a", "128k"],
    ".wma": ["-c:a", "wmav2", "-b:a", "192k"],
}
MAX_CUT_SEGMENTS = 50
OFFICE_EXTS = {".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx"}
MAX_UPLOAD_BYTES = 4 * 1024 * 1024 * 1024

JOBS = {}
JOBS_LOCK = threading.Lock()
ANSI_RE = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")
PERCENT_RE = re.compile(r"(\d{1,3}(?:[.,]\d+)?)%")
JOB_ID_RE = re.compile(r"^[0-9a-f]{32}$")
INVALID_FILENAME_RE = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)

PDF_CSS = """
body { font-family: sans-serif; font-size: 11pt; line-height: 1.5; color: #1f2937; }
h1, h2, h3, h4 { color: #1e3a8a; margin: 14pt 0 6pt; line-height: 1.25; }
h1 { font-size: 22pt; } h2 { font-size: 17pt; } h3 { font-size: 14pt; }
p { margin: 0 0 8pt; }
ul, ol { margin: 0 0 8pt 18pt; padding: 0; }
li { margin: 2pt 0; }
blockquote { margin: 8pt 0; padding: 6pt 10pt; border-left: 3pt solid #93c5fd; background: #eff6ff; color: #374151; }
code { font-family: monospace; font-size: 9.5pt; background: #f3f4f6; padding: 1pt 3pt; }
pre { font-family: monospace; font-size: 9pt; background: #f3f4f6; padding: 8pt; white-space: pre-wrap; }
table { border-collapse: collapse; width: 100%; margin: 8pt 0; }
th, td { border: 1pt solid #cbd5e1; padding: 4pt 6pt; text-align: left; }
th { background: #eff6ff; }
a { color: #2563eb; text-decoration: underline; }
hr { border: 0; border-top: 1pt solid #cbd5e1; margin: 10pt 0; }
"""


# ---------------------------------------------------------------------------
# Gestion des tâches
# ---------------------------------------------------------------------------

def new_job_dir():
    job_id = uuid.uuid4().hex
    job_dir = DOWNLOADS / job_id
    job_dir.mkdir(parents=True, exist_ok=True)
    return job_id, job_dir


def start_job(job_id, job_dir, runner, *args):
    job = {
        "id": job_id,
        "status": "running",
        "progress": 0.0,
        "message": "Préparation…",
        "files": [],
        "error": None,
        "logs": [],
        "created": time.time(),
    }
    with JOBS_LOCK:
        JOBS[job_id] = job
    threading.Thread(
        target=runner,
        args=(job, job_dir, *args),
        daemon=True,
    ).start()
    return job


def scan_files(job_dir, job_id):
    files = []
    for path in sorted(job_dir.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(job_dir).as_posix()
        if rel == "_input" or rel.startswith("_input/"):
            continue
        files.append({
            "name": path.name,
            "size": path.stat().st_size,
            "url": f"/api/media/file/{job_id}/{quote(rel)}",
        })
    return files


def append_log(job, line):
    with JOBS_LOCK:
        job["logs"].append(line)
        if len(job["logs"]) > 80:
            del job["logs"][:-80]
        job["message"] = line[-300:]


def update_job(job, **fields):
    with JOBS_LOCK:
        job.update(fields)


def finish_job(job, job_dir, message):
    files = scan_files(job_dir, job["id"])
    if not files:
        update_job(
            job,
            status="error",
            error="Aucun fichier n'a été produit.",
            message="Aucun fichier produit.",
        )
        return
    update_job(
        job,
        status="done",
        progress=100.0,
        files=files,
        message=message,
    )


def fail_job(job, message):
    update_job(job, status="error", error=message, message=message)


def run_process_job(job, job_dir, cmd, cwd=ROOT, success_message="Conversion terminée."):
    append_log(job, "Démarrage…")
    env = os.environ.copy()
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUNBUFFERED"] = "1"
    env["NO_COLOR"] = "1"
    try:
        proc = subprocess.Popen(
            cmd,
            cwd=str(cwd),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=env,
            creationflags=CREATE_NO_WINDOW,
        )
    except Exception as exc:
        fail_job(job, str(exc))
        return

    for raw_line in proc.stdout:
        line = ANSI_RE.sub("", raw_line).strip()
        if not line:
            continue
        m = PERCENT_RE.search(line)
        with JOBS_LOCK:
            if m:
                try:
                    pct = float(m.group(1).replace(",", "."))
                    if 0 <= pct <= 100:
                        job["progress"] = pct
                except ValueError:
                    pass
            job["logs"].append(line)
            if len(job["logs"]) > 80:
                del job["logs"][:-80]
            job["message"] = line[-300:]

    rc = proc.wait()
    if rc != 0:
        with JOBS_LOCK:
            last_message = job["message"]
        update_job(
            job,
            status="error",
            error=f"Échec de l'opération (code {rc}).",
            message=last_message or f"Échec de l'opération (code {rc}).",
        )
        return
    finish_job(job, job_dir, success_message)


def public_job(job):
    with JOBS_LOCK:
        return {
            "id": job["id"],
            "status": job["status"],
            "progress": round(float(job["progress"]), 1),
            "message": job["message"],
            "files": [dict(entry) for entry in job["files"]],
            "error": job["error"],
            "log": list(job["logs"][-20:]),
        }


# ---------------------------------------------------------------------------
# Téléchargements YouTube / Spotify
# ---------------------------------------------------------------------------

YOUTUBE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{6,20}$")


def normalize_youtube_url(parsed):
    """Extrait l'identifiant de la vidéo et ignore les paramètres de playlist."""
    host = (parsed.hostname or "").lower().rstrip(".")
    path = parsed.path or ""
    video_id = None
    if host == "youtu.be" or host.endswith(".youtu.be"):
        video_id = path.strip("/").split("/")[0]
    elif host == "youtube.com" or host.endswith(".youtube.com"):
        if path.rstrip("/") == "/watch":
            video_id = (parse_qs(parsed.query).get("v") or [None])[0]
        else:
            match = re.match(r"^/(?:shorts|live|embed|v)/([^/?#]+)", path)
            if match:
                video_id = match.group(1)
    if video_id and YOUTUBE_ID_RE.fullmatch(video_id):
        return f"https://www.youtube.com/watch?v={video_id}"
    if (host == "youtube.com" or host.endswith(".youtube.com")) and (
        path.rstrip("/") == "/playlist" or "list" in parse_qs(parsed.query)
    ):
        raise ValueError("Lien de playlist non pris en charge : ouvre la vidéo voulue et copie le lien de la vidéo.")
    raise ValueError("Lien YouTube invalide (youtube.com ou youtu.be attendu).")


def build_download_command(fmt, url, job_dir):
    out_template = str(job_dir / "%(title)s.%(ext)s")
    if fmt == "yt-mp3":
        return [
            sys.executable, "-m", "yt_dlp",
            "--no-color", "--newline", "--no-playlist",
            "-x", "--audio-format", "mp3", "--audio-quality", "0",
            "-o", out_template, url,
        ]
    if fmt == "yt-mp4":
        return [
            sys.executable, "-m", "yt_dlp",
            "--no-color", "--newline", "--no-playlist",
            "-f", "bestvideo+bestaudio/best",
            "--merge-output-format", "mp4",
            "-o", out_template, url,
        ]
    if fmt == "spotify":
        spotify_output = str(job_dir / "{artists} - {title}.{output-ext}")
        return [
            sys.executable, "-m", "spotdl",
            "--format", "mp3",
            "--output", spotify_output,
            url,
        ]
    raise ValueError("Format inconnu.")


def run_download_job(job, job_dir, url, fmt):
    try:
        cmd = build_download_command(fmt, url, job_dir)
    except Exception as exc:
        fail_job(job, str(exc))
        return
    run_process_job(job, job_dir, cmd, success_message="Téléchargement terminé.")


def validate_download_request(data):
    if not isinstance(data, dict):
        raise ValueError("Requête invalide.")
    url = data.get("url")
    fmt = data.get("format")
    if not isinstance(url, str):
        raise ValueError("Lien manquant.")
    url = url.strip()
    if not url or len(url) > 2048:
        raise ValueError("Lien manquant ou trop long.")
    if fmt not in FORMATS:
        raise ValueError("Format inconnu.")

    parsed = urlsplit(url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError("Le lien doit commencer par http:// ou https://.")
    host = (parsed.hostname or "").lower().rstrip(".")
    if fmt.startswith("yt-"):
        allowed = any(host == h or host.endswith("." + h) for h in YOUTUBE_HOSTS)
        if not allowed:
            raise ValueError("Lien YouTube invalide (youtube.com ou youtu.be attendu).")
        return normalize_youtube_url(parsed), fmt
    allowed = any(host == h or host.endswith("." + h) for h in SPOTIFY_HOSTS)
    if not allowed:
        raise ValueError("Lien Spotify invalide (open.spotify.com attendu).")
    return url, fmt


# ---------------------------------------------------------------------------
# Conversions audio / vidéo (FFmpeg)
# ---------------------------------------------------------------------------

def parse_timestamp(value, label):
    """Convertit une position (secondes, min:sec ou h:min:sec) en secondes."""
    if value is None:
        return None
    text = str(value).strip().replace(",", ".")
    if not text:
        return None
    if re.fullmatch(r"\d+(?:\.\d+)?", text):
        return float(text)
    match = re.fullmatch(r"(\d+):(\d{1,2}(?:\.\d+)?)", text)
    if match:
        minutes = int(match.group(1))
        seconds = float(match.group(2))
        if seconds >= 60:
            raise ValueError(f"{label} invalide (les secondes doivent être inférieures à 60).")
        return minutes * 60 + seconds
    match = re.fullmatch(r"(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)", text)
    if match:
        hours = int(match.group(1))
        minutes = int(match.group(2))
        seconds = float(match.group(3))
        if minutes >= 60 or seconds >= 60:
            raise ValueError(f"{label} invalide (minutes et secondes doivent être inférieures à 60).")
        return hours * 3600 + minutes * 60 + seconds
    raise ValueError(f"{label} invalide : utilise des secondes (90), min:sec (1:30) ou h:min:sec (01:02:03).")


def parse_range_query(query):
    """Valide les paramètres start/end d'une requête d'extraction audio."""
    start = parse_timestamp((query.get("start") or [""])[0], "Début")
    end = parse_timestamp((query.get("end") or [""])[0], "Fin")
    if end is not None and end <= 0:
        raise ValueError("La fin doit être supérieure à 0.")
    if start is not None and end is not None and end <= start:
        raise ValueError("La fin doit être après le début.")
    return start, end


def run_audio_job(job, job_dir, input_path, output_name, fmt, bitrate, start=None, end=None):
    output_path = job_dir / output_name
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
    if start is not None and start > 0:
        cmd += ["-ss", f"{start:.3f}"]
    cmd += ["-i", str(input_path), "-vn"]
    if end is not None:
        duration = end - (start or 0.0)
        cmd += ["-t", f"{duration:.3f}"]
    if fmt == "mp3":
        cmd += ["-c:a", "libmp3lame", "-b:a", f"{bitrate}k"]
    elif fmt == "wav":
        cmd += ["-c:a", "pcm_s16le"]
    elif fmt == "flac":
        cmd += ["-c:a", "flac"]
    elif fmt == "ogg":
        cmd += ["-c:a", "libvorbis", "-q:a", "5"]
    elif fmt == "m4a":
        cmd += ["-c:a", "aac", "-b:a", f"{bitrate}k"]
    else:
        fail_job(job, "Format audio inconnu.")
        return
    cmd.append(str(output_path))
    update_job(job, progress=35.0, message="Conversion audio en cours…")
    run_process_job(job, job_dir, cmd, success_message="Conversion audio terminée.")


def parse_segment_time(value, label):
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError(f"{label} invalide.")
    if isinstance(value, (int, float)):
        number = float(value)
        if not math.isfinite(number) or number < 0:
            raise ValueError(f"{label} invalide (nombre positif attendu).")
        return number
    return parse_timestamp(str(value), label)


def parse_segments_query(query):
    """Valide la liste JSON des sections à découper : [{"start": …, "end": …}, …]."""
    raw = (query.get("segments") or [""])[0]
    if not raw:
        raise ValueError("Aucune section à découper.")
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        raise ValueError("Sections invalides.")
    if not isinstance(data, list) or not data:
        raise ValueError("Ajoute au moins une section à découper.")
    if len(data) > MAX_CUT_SEGMENTS:
        raise ValueError(f"Maximum {MAX_CUT_SEGMENTS} sections par fichier.")
    segments = []
    for index, item in enumerate(data, 1):
        if not isinstance(item, dict):
            raise ValueError(f"Section {index} invalide.")
        start = parse_segment_time(item.get("start"), f"Début de la section {index}")
        end = parse_segment_time(item.get("end"), f"Fin de la section {index}")
        if start is None and end is None:
            raise ValueError(f"Section {index} vide : indique un début ou une fin.")
        if end is not None and end <= 0:
            raise ValueError(f"La fin de la section {index} doit être supérieure à 0.")
        if start is not None and end is not None and end <= start:
            raise ValueError(f"La fin de la section {index} doit être après le début.")
        segments.append((start, end))
    return segments


def cut_output_profile(ext):
    if ext in VIDEO_INPUT_EXTS:
        return "video", ".mp4"
    if ext in AUDIO_INPUT_EXTS:
        return "audio", (ext if ext in AUDIO_CODECS else ".mp3")
    return None, None


def run_cut_job(job, job_dir, input_path, output_names, kind, segments):
    total = len(segments)
    audio_args = AUDIO_CODECS.get(input_path.suffix.lower(), AUDIO_CODECS[".mp3"])
    append_log(job, f"Découpage en {total} extrait(s)…")
    for index, ((start, end), output_name) in enumerate(zip(segments, output_names), 1):
        update_job(
            job,
            progress=round((index - 1) / total * 100, 1),
            message=f"Extrait {index}/{total} en cours…",
        )
        cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
        if start is not None and start > 0:
            cmd += ["-ss", f"{start:.3f}"]
        cmd += ["-i", str(input_path)]
        if end is not None:
            cmd += ["-t", f"{end - (start or 0.0):.3f}"]
        if kind == "video":
            cmd += [
                "-c:v", "libx264", "-preset", "medium", "-crf", "23",
                "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k",
                "-movflags", "+faststart",
            ]
        else:
            cmd += ["-vn", *audio_args]
        cmd.append(str(job_dir / output_name))
        try:
            proc = subprocess.run(
                cmd,
                cwd=str(ROOT),
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
                creationflags=CREATE_NO_WINDOW,
            )
        except FileNotFoundError:
            fail_job(job, "FFmpeg est introuvable. Installe FFmpeg et ajoute-le au PATH.")
            return
        except Exception as exc:
            fail_job(job, str(exc))
            return
        if proc.returncode != 0:
            lines = [ANSI_RE.sub("", line).strip() for line in (proc.stdout or "").splitlines() if line.strip()]
            detail = lines[-1] if lines else f"code {proc.returncode}"
            fail_job(job, f"Échec de l'extrait {index}/{total} : {detail}")
            return
        update_job(
            job,
            progress=round(index / total * 100, 1),
            message=f"Extrait {index}/{total} terminé.",
        )
    finish_job(job, job_dir, f"{total} extrait(s) créé(s).")


def run_video_job(job, job_dir, input_path, output_name, fmt):
    output_path = job_dir / output_name
    cmd = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-i", str(input_path),
    ]
    if fmt == "mp4":
        cmd += [
            "-c:v", "libx264", "-preset", "medium", "-crf", "23",
            "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k",
            "-movflags", "+faststart",
        ]
    elif fmt == "webm":
        cmd += [
            "-c:v", "libvpx", "-crf", "10", "-b:v", "1M",
            "-c:a", "libvorbis", "-b:a", "128k",
        ]
    elif fmt == "gif":
        cmd += ["-vf", "fps=12,scale=480:-1:flags=lanczos", "-an"]
    else:
        fail_job(job, "Format vidéo inconnu.")
        return
    cmd.append(str(output_path))
    update_job(job, progress=30.0, message="Conversion vidéo en cours…")
    run_process_job(job, job_dir, cmd, success_message="Conversion vidéo terminée.")


# ---------------------------------------------------------------------------
# Conversion bureautique (Word / Excel / PowerPoint -> PDF)
# ---------------------------------------------------------------------------

def run_office_job(job, job_dir, input_path, output_name):
    update_job(job, progress=25.0, message="Conversion Office en cours…")
    append_log(job, f"Conversion de {input_path.name} en PDF…")
    ext = input_path.suffix.lower()
    output_path = job_dir / output_name
    app = None
    doc = None
    pythoncom = None
    try:
        import pythoncom as pythoncom_module
        pythoncom = pythoncom_module
        import win32com.client
    except ImportError:
        fail_job(job, "pywin32 n'est pas installé : conversion bureautique indisponible.")
        return

    try:
        pythoncom.CoInitialize()
        if ext in (".doc", ".docx"):
            app = win32com.client.DispatchEx("Word.Application")
            app.Visible = False
            app.DisplayAlerts = 0
            doc = app.Documents.Open(str(input_path), ReadOnly=True, AddToRecentFiles=False)
            doc.ExportAsFixedFormat(
                OutputFileName=str(output_path),
                ExportFormat=17,  # wdExportFormatPDF
            )
            doc.Close(False)
            doc = None
            app.Quit()
            app = None
        elif ext in (".xls", ".xlsx"):
            app = win32com.client.DispatchEx("Excel.Application")
            app.Visible = False
            app.DisplayAlerts = False
            doc = app.Workbooks.Open(str(input_path), ReadOnly=True)
            doc.ExportAsFixedFormat(0, str(output_path))  # xlTypePDF
            doc.Close(False)
            doc = None
            app.Quit()
            app = None
        elif ext in (".ppt", ".pptx"):
            app = win32com.client.DispatchEx("PowerPoint.Application")
            doc = app.Presentations.Open(str(input_path), ReadOnly=True, Untitled=False, WithWindow=False)
            doc.SaveAs(str(output_path), 32)  # ppSaveAsPDF
            doc.Close()
            doc = None
            app.Quit()
            app = None
        else:
            fail_job(job, "Format bureautique non pris en charge.")
            return
    except Exception as exc:
        fail_job(job, f"La conversion a échoué : {exc}")
        return
    finally:
        try:
            if doc is not None:
                doc.Close(False)
        except Exception:
            pass
        try:
            if app is not None:
                app.Quit()
        except Exception:
            pass
        try:
            if pythoncom is not None:
                pythoncom.CoUninitialize()
        except Exception:
            pass

    finish_job(job, job_dir, "Conversion en PDF terminée.")


# ---------------------------------------------------------------------------
# HTML / Markdown -> PDF (PyMuPDF)
# ---------------------------------------------------------------------------

def run_html_pdf_job(job, job_dir, input_path, output_name):
    update_job(job, progress=35.0, message="Génération du PDF…")
    append_log(job, "Génération du PDF…")
    try:
        try:
            import pymupdf as fitz
        except ImportError:
            import fitz
        html = input_path.read_text(encoding="utf-8", errors="replace")
        story = fitz.Story(html=html, user_css=PDF_CSS)
        output_path = job_dir / output_name
        writer = fitz.DocumentWriter(str(output_path))
        box = fitz.paper_rect("a4")
        where = box + (54, 54, -54, -54)
        more = 1
        while more:
            device = writer.begin_page(box)
            more, _ = story.place(where)
            story.draw(device)
            writer.end_page()
        writer.close()
    except Exception as exc:
        fail_job(job, f"Génération du PDF impossible : {exc}")
        return
    finish_job(job, job_dir, "PDF généré.")


# ---------------------------------------------------------------------------
# Réception des fichiers
# ---------------------------------------------------------------------------

def receive_file(handler, job_dir, fallback_name):
    length = int(handler.headers.get("Content-Length") or "0")
    if length <= 0 or length > MAX_UPLOAD_BYTES:
        raise ValueError("Fichier vide ou trop volumineux.")
    raw_name = unquote(handler.headers.get("X-File-Name") or "")
    safe_name = INVALID_FILENAME_RE.sub("_", Path(raw_name).name).strip(" .")
    if not safe_name:
        safe_name = fallback_name
    input_dir = job_dir / "_input"
    input_dir.mkdir(parents=True, exist_ok=True)
    target = input_dir / safe_name
    remaining = length
    with open(target, "wb") as output:
        while remaining > 0:
            chunk = handler.rfile.read(min(1024 * 1024, remaining))
            if not chunk:
                raise ValueError("Envoi du fichier interrompu.")
            output.write(chunk)
            remaining -= len(chunk)
    return target, safe_name


def receive_text(handler, job_dir, fallback_name):
    length = int(handler.headers.get("Content-Length") or "0")
    if length <= 0 or length > 10 * 1024 * 1024:
        raise ValueError("Contenu vide ou trop volumineux.")
    raw_name = unquote(handler.headers.get("X-File-Name") or "")
    safe_name = INVALID_FILENAME_RE.sub("_", Path(raw_name).name).strip(" .") or fallback_name
    body = handler.rfile.read(length)
    input_dir = job_dir / "_input"
    input_dir.mkdir(parents=True, exist_ok=True)
    target = input_dir / safe_name
    target.write_text(body.decode("utf-8", errors="replace"), encoding="utf-8")
    return target, safe_name


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, fmt, *args):
        stream = sys.stdout
        if stream is None:
            return
        try:
            stream.write("[File Forge] " + (fmt % args) + "\n")
            stream.flush()
        except Exception:
            pass

    def end_headers(self):
        # Fichiers de l'application toujours revalidés : pas de vieux modules JS en cache.
        if not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def send_json(self, payload, status=200):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def check_origin(self):
        origin = self.headers.get("Origin")
        if origin and origin not in ALLOWED_ORIGINS:
            self.send_json({"error": "Origine non autorisée."}, 403)
            return False
        return True

    def do_GET(self):
        parsed = urlsplit(self.path)
        path = parsed.path

        if path == "/api/media/health":
            self.send_json({"ok": True})
            return

        if path.startswith("/api/media/job/"):
            job_id = path[len("/api/media/job/"):].strip("/")
            with JOBS_LOCK:
                job = JOBS.get(job_id)
            if not job:
                self.send_json({"error": "Tâche introuvable."}, 404)
                return
            self.send_json(public_job(job))
            return

        if path.startswith("/api/media/file/"):
            self.serve_media_file(parsed)
            return

        super().do_GET()

    def serve_media_file(self, parsed):
        rest = unquote(parsed.path[len("/api/media/file/"):])
        job_id, sep, rel = rest.partition("/")
        if not sep or not JOB_ID_RE.fullmatch(job_id) or not rel:
            self.send_error(404)
            return
        job_dir = (DOWNLOADS / job_id).resolve()
        target = (job_dir / rel).resolve()
        try:
            target.relative_to(job_dir)
        except ValueError:
            self.send_error(404)
            return
        if not target.is_file():
            self.send_error(404)
            return
        if target.relative_to(job_dir).parts[:1] == ("_input",):
            self.send_error(404)
            return

        ctype = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        download = parse_qs(parsed.query).get("download", ["0"])[0] in ("1", "true")
        ascii_name = target.name.encode("ascii", "ignore").decode("ascii").replace('"', "") or "fichier"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(target.stat().st_size))
        self.send_header("Cache-Control", "no-store")
        if download:
            self.send_header(
                "Content-Disposition",
                f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(target.name)}",
            )
        self.end_headers()
        with open(target, "rb") as source:
            shutil.copyfileobj(source, self.wfile, length=1024 * 1024)

    def do_POST(self):
        parsed = urlsplit(self.path)
        path = parsed.path
        query = parse_qs(parsed.query)

        if path == "/api/media/start":
            self.handle_download_start()
        elif path == "/api/media/convert-audio":
            self.handle_audio_convert(query)
        elif path == "/api/media/cut":
            self.handle_cut(query)
        elif path == "/api/media/convert-video":
            self.handle_video_convert(query)
        elif path == "/api/docs/office-to-pdf":
            self.handle_office_convert()
        elif path == "/api/docs/html-to-pdf":
            self.handle_html_pdf()
        else:
            self.send_json({"error": "Route inconnue."}, 404)

    def handle_download_start(self):
        if not self.check_origin():
            return
        content_type = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        if content_type != "application/json":
            self.send_json({"error": "Content-Type application/json attendu."}, 400)
            return
        try:
            length = int(self.headers.get("Content-Length") or "0")
            if length <= 0 or length > 65536:
                raise ValueError("Requête vide ou trop volumineuse.")
            data = json.loads(self.rfile.read(length).decode("utf-8"))
            url, fmt = validate_download_request(data)
        except (ValueError, json.JSONDecodeError) as exc:
            self.send_json({"error": str(exc) or "Requête invalide."}, 400)
            return
        job_id, job_dir = new_job_dir()
        job = start_job(job_id, job_dir, run_download_job, url, fmt)
        self.send_json(public_job(job), 202)

    def handle_audio_convert(self, query):
        if not self.check_origin():
            return
        fmt = (query.get("format") or ["mp3"])[0].lower()
        bitrate = (query.get("bitrate") or ["192"])[0]
        if fmt not in AUDIO_FORMATS:
            self.send_json({"error": "Format audio non pris en charge."}, 400)
            return
        if bitrate not in AUDIO_BITRATES:
            bitrate = "192"
        try:
            start, end = parse_range_query(query)
        except ValueError as exc:
            self.send_json({"error": str(exc)}, 400)
            return
        job_id, job_dir = new_job_dir()
        try:
            input_path, display_name = receive_file(self, job_dir, f"audio.{fmt}")
        except ValueError as exc:
            shutil.rmtree(job_dir, ignore_errors=True)
            self.send_json({"error": str(exc)}, 400)
            return
        output_name = f"{Path(display_name).stem or 'audio'}.{fmt}"
        job = start_job(job_id, job_dir, run_audio_job, input_path, output_name, fmt, bitrate, start, end)
        self.send_json(public_job(job), 202)

    def handle_cut(self, query):
        if not self.check_origin():
            return
        try:
            segments = parse_segments_query(query)
        except ValueError as exc:
            self.send_json({"error": str(exc)}, 400)
            return
        job_id, job_dir = new_job_dir()
        try:
            input_path, display_name = receive_file(self, job_dir, "media.mp4")
        except ValueError as exc:
            shutil.rmtree(job_dir, ignore_errors=True)
            self.send_json({"error": str(exc)}, 400)
            return
        kind, out_ext = cut_output_profile(input_path.suffix.lower())
        if kind is None:
            shutil.rmtree(job_dir, ignore_errors=True)
            self.send_json({"error": "Format non pris en charge (fichier audio ou vidéo attendu)."}, 400)
            return
        stem = Path(display_name).stem or "media"
        width = len(str(len(segments)))
        output_names = [f"{stem}_extrait_{i:0{width}d}{out_ext}" for i in range(1, len(segments) + 1)]
        job = start_job(job_id, job_dir, run_cut_job, input_path, output_names, kind, segments)
        self.send_json(public_job(job), 202)

    def handle_video_convert(self, query):
        if not self.check_origin():
            return
        fmt = (query.get("format") or ["mp4"])[0].lower()
        if fmt not in VIDEO_FORMATS:
            self.send_json({"error": "Format vidéo non pris en charge."}, 400)
            return
        job_id, job_dir = new_job_dir()
        try:
            input_path, display_name = receive_file(self, job_dir, f"video.{fmt}")
        except ValueError as exc:
            shutil.rmtree(job_dir, ignore_errors=True)
            self.send_json({"error": str(exc)}, 400)
            return
        output_name = f"{Path(display_name).stem or 'video'}.{fmt}"
        job = start_job(job_id, job_dir, run_video_job, input_path, output_name, fmt)
        self.send_json(public_job(job), 202)

    def handle_office_convert(self):
        if not self.check_origin():
            return
        job_id, job_dir = new_job_dir()
        try:
            input_path, display_name = receive_file(self, job_dir, "document.docx")
        except ValueError as exc:
            shutil.rmtree(job_dir, ignore_errors=True)
            self.send_json({"error": str(exc)}, 400)
            return
        ext = input_path.suffix.lower()
        if ext not in OFFICE_EXTS:
            shutil.rmtree(job_dir, ignore_errors=True)
            self.send_json({"error": "Format bureautique non pris en charge (Word, Excel, PowerPoint)."}, 400)
            return
        output_name = f"{Path(display_name).stem or 'document'}.pdf"
        job = start_job(job_id, job_dir, run_office_job, input_path, output_name)
        self.send_json(public_job(job), 202)

    def handle_html_pdf(self):
        if not self.check_origin():
            return
        job_id, job_dir = new_job_dir()
        try:
            input_path, display_name = receive_text(self, job_dir, "document.html")
        except ValueError as exc:
            shutil.rmtree(job_dir, ignore_errors=True)
            self.send_json({"error": str(exc)}, 400)
            return
        output_name = f"{Path(display_name).stem or 'document'}.pdf"
        job = start_job(job_id, job_dir, run_html_pdf_job, input_path, output_name)
        self.send_json(public_job(job), 202)


SERVER_LOCK_HANDLE = None


def acquire_server_lock(port):
    """Garantit une seule instance de File Forge par port (mutex Windows)."""
    global SERVER_LOCK_HANDLE
    if os.name != "nt":
        return
    import ctypes
    from ctypes import wintypes
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateMutexW.argtypes = [wintypes.LPVOID, wintypes.BOOL, wintypes.LPCWSTR]
    kernel32.CreateMutexW.restype = wintypes.HANDLE
    handle = kernel32.CreateMutexW(None, False, f"Local\\FileForgeServer{port}")
    if not handle:
        return
    if ctypes.get_last_error() == 183:  # ERROR_ALREADY_EXISTS
        kernel32.CloseHandle(handle)
        raise OSError(errno.EADDRINUSE, f"File Forge écoute déjà sur le port {port}.")
    SERVER_LOCK_HANDLE = handle


def release_server_lock():
    global SERVER_LOCK_HANDLE
    if os.name == "nt" and SERVER_LOCK_HANDLE:
        import ctypes
        ctypes.windll.kernel32.CloseHandle(SERVER_LOCK_HANDLE)
    SERVER_LOCK_HANDLE = None


class Server(ThreadingHTTPServer):
    # SO_REUSEADDR permet un redémarrage immédiat malgré les sockets TIME_WAIT ;
    # sous Windows il autorise aussi plusieurs écoutes sur le même port, d'où
    # le mutex nommé ci-dessus pour garantir une instance unique.
    allow_reuse_address = True
    allow_reuse_port = False

    def __init__(self, server_address, RequestHandlerClass, bind_and_activate=True):
        acquire_server_lock(server_address[1])
        try:
            super().__init__(server_address, RequestHandlerClass, bind_and_activate)
        except Exception:
            release_server_lock()
            raise


def main():
    if DOWNLOADS.exists():
        shutil.rmtree(DOWNLOADS, ignore_errors=True)
    DOWNLOADS.mkdir(parents=True, exist_ok=True)

    server = Server(("127.0.0.1", PORT), Handler)
    print(f"File Forge -- http://localhost:{PORT}/", flush=True)
    print("Ferme cette fenetre pour arrêter le serveur.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
