"""Taller web personal: servidor local con herramientas de audio, vídeo e imagen.

Arranca con «Iniciar Taller.bat» (o `python app.py`) y abre http://localhost:5077
"""
import io
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import uuid
import webbrowser
from pathlib import Path

from flask import Flask, abort, jsonify, request, send_file, send_from_directory
from PIL import Image, ImageOps

try:  # fotos del móvil (.heic)
    import pillow_heif

    pillow_heif.register_heif_opener()
except Exception:
    pass

BASE = Path(__file__).resolve().parent
SALIDA = BASE / "salida"
TMP = SALIDA / ".tmp"
SALIDA.mkdir(exist_ok=True)
TMP.mkdir(exist_ok=True)
PUERTO = int(os.environ.get("TALLER_PUERTO", "5077"))

app = Flask(__name__, static_folder=str(BASE / "static"), static_url_path="/static")
app.config["MAX_CONTENT_LENGTH"] = 4 * 1024 * 1024 * 1024  # 4 GB


# ---------------------------------------------------------------- utilidades
def ffmpeg_bin():
    exe = shutil.which("ffmpeg")
    if exe:
        return exe
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return None


def js_runtimes():
    """yt-dlp necesita un motor de JavaScript para YouTube (deno, node o bun)."""
    return {n: {} for n in ("deno", "node", "bun") if shutil.which(n)}


def ruta_libre(carpeta: Path, nombre: str) -> Path:
    nombre = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", nombre).strip() or "archivo"
    destino = carpeta / nombre
    stem, ext = destino.stem, destino.suffix
    n = 2
    while destino.exists():
        destino = carpeta / f"{stem} ({n}){ext}"
        n += 1
    return destino


def guardar_subida(f) -> Path:
    ext = Path(f.filename or "").suffix.lower()
    destino = TMP / f"{uuid.uuid4().hex}{ext}"
    f.save(destino)
    return destino


def segundos(txt) -> float:
    """Acepta 83, 83.5, '1:23', '1:23.5' o '0:01:23'."""
    if txt in (None, ""):
        return 0.0
    partes = str(txt).strip().replace(",", ".").split(":")
    total = 0.0
    for p in partes:
        total = total * 60 + float(p or 0)
    return total


# ---------------------------------------------------------------- trabajos
TRABAJOS = {}
LOCK = threading.Lock()


def nuevo_trabajo(func, *args):
    tid = uuid.uuid4().hex[:12]
    t = {"id": tid, "estado": "trabajando", "progreso": 0.0, "mensaje": "Empezando…",
         "archivo": None, "nombre": None, "error": None, "creado": time.time()}
    with LOCK:
        TRABAJOS[tid] = t

    def correr():
        try:
            func(t, *args)
            if t["archivo"]:
                t["estado"], t["progreso"], t["mensaje"] = "listo", 100.0, "¡Listo!"
        except Exception as e:  # noqa: BLE001
            t["estado"], t["error"] = "error", limpiar_error(str(e))
            t["mensaje"] = "Ha fallado"

    threading.Thread(target=correr, daemon=True).start()
    return tid


ERRORES_CLAROS = [
    (r"HTTP Error 410|HTTP Error 404|Video unavailable|This video is unavailable|has been removed",
     "Ese vídeo ya no existe o lo han quitado (la web lo ha borrado o desactivado)."),
    (r"Private video|members-only|Join this channel", "Ese vídeo es privado o solo para miembros."),
    (r"Sign in to confirm your age|age-restricted|inappropriate for some users",
     "Ese vídeo tiene restricción de edad y pide iniciar sesión."),
    (r"not available in your country|geo.?restrict", "Ese vídeo no está disponible en tu país."),
    (r"HTTP Error 403", "La web ha bloqueado la descarga. Prueba otra vez en un rato."),
    (r"HTTP Error 429|Too Many Requests", "Demasiadas descargas seguidas. Espera unos minutos."),
    (r"Unsupported URL", "Esa web o ese enlace no es compatible."),
    (r"is not a valid URL", "Eso no parece un enlace válido."),
    (r"Unable to download webpage|getaddrinfo failed|timed out",
     "No he podido conectar con la web. Revisa el enlace y tu conexión."),
]


def limpiar_error(msg: str) -> str:
    msg = re.sub(r"\x1b\[[0-9;]*m", "", msg).replace("ERROR: ", "").strip()
    for patron, claro in ERRORES_CLAROS:
        if re.search(patron, msg, re.I):
            return f"{claro}\n(Detalle: {msg[:300]})"
    return msg[:600]


@app.get("/api/trabajo/<tid>")
def ver_trabajo(tid):
    t = TRABAJOS.get(tid) or abort(404)
    return jsonify({k: v for k, v in t.items() if k != "archivo"})


@app.get("/api/trabajo/<tid>/archivo")
def bajar_trabajo(tid):
    t = TRABAJOS.get(tid) or abort(404)
    if not t["archivo"] or not Path(t["archivo"]).exists():
        abort(404)
    return send_file(t["archivo"], as_attachment=True, download_name=Path(t["archivo"]).name)


# ---------------------------------------------------------------- ffmpeg
CODEC_AUDIO = {
    "mp3": ["-c:a", "libmp3lame"], "m4a": ["-c:a", "aac"], "aac": ["-c:a", "aac"],
    "ogg": ["-c:a", "libvorbis"], "opus": ["-c:a", "libopus"],
    "wav": ["-c:a", "pcm_s16le"], "flac": ["-c:a", "flac"],
}
CALIDAD = {  # crf de vídeo, kbps de audio
    "alta": (18, 320), "media": (23, 192), "baja": (30, 128),
}
FORMATOS_IMAGEN = {"png", "jpg", "webp", "bmp", "gif", "ico", "tiff", "tga"}
ENTRADAS_IMAGEN = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".ico", ".tif", ".tiff",
                   ".tga", ".heic", ".heif", ".avif", ".jfif"}


def duracion(src: Path) -> float:
    r = subprocess.run([ffmpeg_bin(), "-hide_banner", "-i", str(src)], capture_output=True,
                       text=True, encoding="utf-8", errors="replace")
    m = re.search(r"Duration: (\d+):(\d+):(\d+(?:\.\d+)?)", r.stderr)
    return int(m[1]) * 3600 + int(m[2]) * 60 + float(m[3]) if m else 0.0


def args_salida(destino: str, calidad="media", ancho=None, fps=None):
    crf, kbps = CALIDAD.get(calidad, CALIDAD["media"])
    escala = f"scale={int(ancho)}:-2" if ancho else None
    if destino == "gif":
        fps = fps or 12
        w = int(ancho) if ancho else 480
        return ["-vf", f"fps={fps},scale={w}:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse",
                "-loop", "0"]
    if destino in CODEC_AUDIO:
        a = ["-vn", *CODEC_AUDIO[destino]]
        if destino not in ("wav", "flac"):
            a += ["-b:a", f"{kbps}k"]
        return a
    if destino in ("png", "jpg", "webp", "bmp"):
        return ["-frames:v", "1"] + (["-vf", escala] if escala else [])
    vf = ["-vf", escala] if escala else []
    if destino == "webm":
        return ["-c:v", "libvpx-vp9", "-crf", str(crf + 10), "-b:v", "0", "-row-mt", "1", *vf,
                "-c:a", "libopus", "-b:a", f"{min(kbps, 256)}k"]
    if destino == "avi":
        return ["-c:v", "mpeg4", "-q:v", "3", *vf, "-c:a", "libmp3lame", "-b:a", f"{kbps}k"]
    # mp4, mov, mkv
    a = ["-c:v", "libx264", "-preset", "medium", "-crf", str(crf), "-pix_fmt", "yuv420p", *vf,
         "-c:a", "aac", "-b:a", f"{kbps}k"]
    if destino in ("mp4", "mov"):
        a += ["-movflags", "+faststart"]
    return a


def correr_ffmpeg(t, entrada_args, salida_args, destino: Path, dur: float):
    exe = ffmpeg_bin()
    if not exe:
        raise RuntimeError("No encuentro ffmpeg. Ejecuta «Instalar.bat» otra vez.")
    log = TMP / f"{t['id']}.log"
    cmd = [exe, "-hide_banner", "-y", *entrada_args, *salida_args, "-progress", "pipe:1", "-nostats",
           str(destino)]
    with open(log, "w", encoding="utf-8", errors="replace") as err:
        p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=err, text=True,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        for linea in p.stdout:
            if linea.startswith("out_time_us=") and dur > 0:
                try:
                    t["progreso"] = min(99.0, int(linea.split("=")[1]) / 1e6 / dur * 100)
                except ValueError:
                    pass
        p.wait()
    if p.returncode != 0:
        texto = log.read_text(encoding="utf-8", errors="replace").strip().splitlines()
        destino.unlink(missing_ok=True)
        raise RuntimeError("ffmpeg: " + " | ".join(texto[-4:]))
    log.unlink(missing_ok=True)
    t["archivo"] = str(destino)
    t["nombre"] = destino.name


# ---------------------------------------------------------------- conversor
def convertir_imagen(t, src: Path, nombre: str, destino: str, calidad: str, ancho):
    t["mensaje"] = "Convirtiendo imagen…"
    im = Image.open(src)
    im = ImageOps.exif_transpose(im)
    if ancho:
        ancho = int(ancho)
        im = im.resize((ancho, max(1, round(im.height * ancho / im.width))), Image.LANCZOS)
    tiene_alfa = im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info)
    q = {"alta": 95, "media": 85, "baja": 65}.get(calidad, 85)
    salida = ruta_libre(SALIDA, f"{Path(nombre).stem}.{destino}")
    if destino in ("jpg", "bmp"):
        if tiene_alfa:
            fondo = Image.new("RGB", im.size, (255, 255, 255))
            fondo.paste(im.convert("RGBA"), mask=im.convert("RGBA").getchannel("A"))
            im = fondo
        im = im.convert("RGB")
    elif tiene_alfa or destino in ("png", "webp", "ico", "tga", "tiff"):
        im = im.convert("RGBA") if tiene_alfa else im.convert("RGB")
    opciones = {
        "jpg": dict(format="JPEG", quality=q, optimize=True),
        "webp": dict(format="WEBP", quality=q, method=6),
        "png": dict(format="PNG", optimize=True),
        "ico": dict(format="ICO", sizes=[(s, s) for s in (16, 32, 48, 64, 128, 256)
                                         if s <= max(im.size)] or [(16, 16)]),
        "gif": dict(format="GIF"), "bmp": dict(format="BMP"),
        "tiff": dict(format="TIFF"), "tga": dict(format="TGA"),
    }[destino]
    im.save(salida, **opciones)
    t["archivo"], t["nombre"] = str(salida), salida.name


def tarea_convertir(t, src: Path, nombre: str, destino: str, calidad: str, ancho, fps):
    try:
        if src.suffix.lower() in ENTRADAS_IMAGEN and destino in FORMATOS_IMAGEN:
            convertir_imagen(t, src, nombre, destino, calidad, ancho)
            return
        t["mensaje"] = "Convirtiendo con ffmpeg…"
        salida = ruta_libre(SALIDA, f"{Path(nombre).stem}.{destino}")
        correr_ffmpeg(t, ["-i", str(src)], args_salida(destino, calidad, ancho, fps), salida, duracion(src))
    finally:
        src.unlink(missing_ok=True)


@app.post("/api/convertir")
def convertir():
    f = request.files.get("archivo") or abort(400)
    destino = request.form.get("formato", "mp4").lower().lstrip(".")
    src = guardar_subida(f)
    tid = nuevo_trabajo(tarea_convertir, src, f.filename, destino, request.form.get("calidad", "media"),
                        request.form.get("ancho") or None, request.form.get("fps") or None)
    return jsonify({"id": tid})


# ---------------------------------------------------------------- recortar
def tarea_recortar(t, src: Path, nombre: str, inicio: float, fin: float, rapido: bool):
    try:
        ext = src.suffix.lower().lstrip(".") or "mp4"
        dur = duracion(src)
        fin = fin if fin > 0 else dur
        if fin <= inicio:
            raise RuntimeError("El final tiene que ir después del inicio.")
        largo = fin - inicio
        salida = ruta_libre(SALIDA, f"{Path(nombre).stem} (recorte){src.suffix.lower()}")
        t["mensaje"] = "Recortando…"
        entrada = ["-ss", f"{inicio:.3f}", "-i", str(src), "-t", f"{largo:.3f}"]
        if rapido:
            salida_args = ["-c", "copy", "-avoid_negative_ts", "make_zero"]
        else:
            salida_args = args_salida(ext, "alta")
        correr_ffmpeg(t, entrada, salida_args, salida, largo)
    finally:
        src.unlink(missing_ok=True)


@app.post("/api/recortar")
def recortar():
    f = request.files.get("archivo") or abort(400)
    src = guardar_subida(f)
    tid = nuevo_trabajo(tarea_recortar, src, f.filename, segundos(request.form.get("inicio")),
                        segundos(request.form.get("fin")), request.form.get("rapido") == "1")
    return jsonify({"id": tid})


# ---------------------------------------------------------------- YouTube
def opciones_ytdlp():
    o = {"quiet": True, "no_warnings": True, "noplaylist": True, "windowsfilenames": True,
         "ffmpeg_location": ffmpeg_bin()}
    js = js_runtimes()
    if js:
        o["js_runtimes"] = js
    return o


@app.post("/api/youtube/info")
def yt_info():
    import yt_dlp

    url = ((request.json or {}).get("url") or "").strip()
    if not url:
        return jsonify({"error": "Pega un enlace primero."}), 400
    try:
        with yt_dlp.YoutubeDL({**opciones_ytdlp(), "skip_download": True}) as ydl:
            info = ydl.extract_info(url, download=False)
    except Exception as e:  # noqa: BLE001
        return jsonify({"error": limpiar_error(str(e))}), 400
    alturas = sorted({f["height"] for f in info.get("formats", [])
                      if f.get("height") and f.get("vcodec") not in (None, "none")}, reverse=True)
    return jsonify({"titulo": info.get("title"), "miniatura": info.get("thumbnail"),
                    "duracion": info.get("duration"), "canal": info.get("uploader") or info.get("channel"),
                    "alturas": alturas})


def tarea_youtube(t, url, tipo, calidad, formato, desde=None, hasta=None):
    import yt_dlp
    from yt_dlp.utils import download_range_func

    partes = {"n": 0}

    def gancho(d):
        if d["status"] == "downloading":
            total = d.get("total_bytes") or d.get("total_bytes_estimate")
            if total:
                t["progreso"] = min(99.0, d.get("downloaded_bytes", 0) / total * 100)
            vel = (d.get("_speed_str") or "").strip()
            pieza = " (vídeo)" if tipo == "video" and partes["n"] == 0 else (" (audio)" if tipo == "video" else "")
            t["mensaje"] = f"Descargando{pieza}… {vel}".strip()
        elif d["status"] == "finished":
            partes["n"] += 1
            t["mensaje"] = "Procesando con ffmpeg…"

    o = {**opciones_ytdlp(), "outtmpl": str(SALIDA / "%(title).120B [%(id)s].%(ext)s"),
         "progress_hooks": [gancho], "overwrites": True}
    if tipo == "audio":
        o["format"] = "bestaudio/best"
        o["postprocessors"] = [{"key": "FFmpegExtractAudio", "preferredcodec": formato,
                                "preferredquality": str(calidad)}]
    else:
        orden = [] if calidad == "max" else [f"res:{int(calidad)}"]
        orden += ["ext:webm:webm"] if formato == "webm" else ["vcodec:h264", "ext:mp4:m4a"]
        o["format"] = "bv*+ba/b"
        o["format_sort"] = orden
        o["merge_output_format"] = formato
    if desde is not None:  # solo un trozo: yt-dlp baja únicamente ese tramo
        o["download_ranges"] = download_range_func(None, [(desde, hasta)])
        o["force_keyframes_at_cuts"] = True  # corte exacto (recodifica solo el trozo)
        marca = f"{int(desde // 60)}-{int(desde % 60):02d} a {int(hasta // 60)}-{int(hasta % 60):02d}"
        o["outtmpl"] = str(SALIDA / f"%(title).110B [%(id)s] ({marca}).%(ext)s")
        t["mensaje"] = "Bajando solo el trozo elegido…"
    else:
        t["mensaje"] = "Conectando con YouTube…"
    with yt_dlp.YoutubeDL(o) as ydl:
        info = ydl.extract_info(url, download=True)
    descargas = info.get("requested_downloads") or [{}]
    ruta = descargas[0].get("filepath") or descargas[0].get("_filename")
    if not ruta or not Path(ruta).exists():
        raise RuntimeError("La descarga terminó pero no encuentro el archivo.")
    t["archivo"], t["nombre"] = ruta, Path(ruta).name


@app.post("/api/youtube/descargar")
def yt_descargar():
    d = request.json or {}
    url = (d.get("url") or "").strip()
    if not url:
        return jsonify({"error": "Pega un enlace primero."}), 400
    desde = hasta = None
    if d.get("desde") not in (None, "") or d.get("hasta") not in (None, ""):
        try:
            desde, hasta = segundos(d.get("desde")), segundos(d.get("hasta"))
        except ValueError:
            return jsonify({"error": "No entiendo los tiempos del trozo. Usa por ejemplo 3:00 y 5:25."}), 400
        if not hasta or hasta <= desde:
            return jsonify({"error": "El «hasta» tiene que ir después del «desde»."}), 400
    tid = nuevo_trabajo(tarea_youtube, url, d.get("tipo", "video"), d.get("calidad", "1080"),
                        d.get("formato", "mp4"), desde, hasta)
    return jsonify({"id": tid})


# ---------------------------------------------------------------- quitar fondo
SESIONES = {}
SESION_LOCK = threading.Lock()
MODELOS = {"isnet-general-use", "u2net", "u2net_human_seg", "isnet-anime", "silueta", "birefnet-general-lite"}


@app.post("/api/quitar-fondo")
def quitar_fondo():
    try:
        from rembg import new_session, remove
    except Exception:
        return jsonify({"error": "Falta instalar rembg. Ejecuta «Instalar.bat»."}), 500
    f = request.files.get("imagen") or abort(400)
    modelo = request.form.get("modelo", "isnet-general-use")
    modelo = modelo if modelo in MODELOS else "isnet-general-use"
    with SESION_LOCK:
        if modelo not in SESIONES:
            SESIONES[modelo] = new_session(modelo)
        sesion = SESIONES[modelo]
    im = ImageOps.exif_transpose(Image.open(f.stream)).convert("RGBA")
    res = remove(im, session=sesion, post_process_mask=request.form.get("suavizar") == "1")
    if request.form.get("recortar") == "1":
        caja = res.getchannel("A").getbbox()
        if caja:
            res = res.crop(caja)
    salida = ruta_libre(SALIDA, f"{Path(f.filename or 'imagen').stem} (sin fondo).png")
    res.save(salida, "PNG")
    buf = io.BytesIO()
    res.save(buf, "PNG")
    buf.seek(0)
    return send_file(buf, mimetype="image/png", download_name=salida.name)


# ---------------------------------------------------------------- general
@app.get("/api/estado")
def estado():
    def hay(mod):
        try:
            __import__(mod)
            return True
        except Exception:
            return False

    return jsonify({"ffmpeg": bool(ffmpeg_bin()), "ytdlp": hay("yt_dlp"), "rembg": hay("rembg"),
                    "js": list(js_runtimes()), "carpeta": str(SALIDA)})


@app.post("/api/abrir-carpeta")
def abrir_carpeta():
    if sys.platform.startswith("win"):
        os.startfile(SALIDA)  # noqa: S606
    elif sys.platform == "darwin":
        subprocess.Popen(["open", str(SALIDA)])
    else:
        subprocess.Popen(["xdg-open", str(SALIDA)])
    return jsonify({"ok": True})


@app.get("/")
def inicio():
    return send_from_directory(BASE / "static", "index.html")


def limpiar_tmp():
    for p in TMP.glob("*"):
        if p.name == "taller.log":
            continue
        try:
            p.unlink()
        except OSError:
            pass


@app.post("/api/apagar")
def apagar():
    threading.Timer(0.5, lambda: os._exit(0)).start()
    return jsonify({"ok": True})


def ya_abierto() -> bool:
    import socket

    with socket.socket() as s:
        s.settimeout(0.3)
        return s.connect_ex(("127.0.0.1", PUERTO)) == 0


def actualizar_ytdlp():
    """YouTube cambia a menudo: actualiza yt-dlp en segundo plano (vale para la próxima descarga)."""
    try:
        subprocess.run([sys.executable.replace("pythonw", "python"), "-m", "pip", "install", "-U", "-q",
                        "yt-dlp[default,curl-cffi]"], capture_output=True, timeout=300,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except Exception:
        pass


if __name__ == "__main__":
    url = f"http://localhost:{PUERTO}"
    sin_navegador = "--sin-navegador" in sys.argv
    if ya_abierto():  # ya estaba encendido: solo abrimos la página
        if not sin_navegador:
            webbrowser.open(url)
        sys.exit(0)
    if sys.stdout is None:  # arrancado sin ventana (pythonw): los mensajes van a un archivo
        sys.stdout = sys.stderr = open(TMP / "taller.log", "w", encoding="utf-8", buffering=1)
    limpiar_tmp()
    print(f"\n  Taller abierto en {url}\n  (cierra esta ventana o pulsa «Apagar» en la página)\n")
    if "--sin-actualizar" not in sys.argv:
        threading.Thread(target=actualizar_ytdlp, daemon=True).start()
    if not sin_navegador:
        threading.Timer(1.2, lambda: webbrowser.open(url)).start()
    app.run(host="127.0.0.1", port=PUERTO, threaded=True, debug=False)
