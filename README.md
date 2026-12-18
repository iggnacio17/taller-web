# 🛠️ Taller

Taller web personal que corre en tu PC: abres un archivo y se abre una página con varias herramientas.
Todo se procesa en local; lo que generas se guarda en la carpeta `salida/`.

| Herramienta | Qué hace |
|---|---|
| ▶ **Descargar de YouTube** | Vídeo (144p → 4K, MP4/WEBM/MKV) o solo audio (MP3, M4A, WAV, FLAC, OPUS a 128-320 kbps). Vale también para Shorts y [muchas otras webs](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md). |
| ✂ **Quitar fondo** | PNG transparente con IA ([rembg](https://github.com/danielgatis/rembg)). Modelos para uso general, personas y anime. Varias imágenes a la vez, recorte del espacio vacío y color de fondo opcional. |
| ▦ **Texturas PSX** | Pixelado estilo PlayStation 1: baja resolución, paleta limitada, color de 15 bits, tramado Bayer 4×4, transparencia de 1 bit y vista en mosaico para comprobar que la textura repite bien. |
| ⇄ **Convertir archivos** | Imagen (PNG, JPG, WEBP, ICO, BMP, TGA, TIFF, HEIC de entrada), audio (MP3, WAV, M4A, OGG, FLAC, OPUS) y vídeo (MP4, WEBM, MKV, MOV, AVI, GIF animado). Con calidad y ancho. |
| ⌁ **Recortar audio/vídeo** | Marca inicio y fin mientras lo reproduces y corta (exacto o rápido sin recodificar). |

## Instalar (Windows)

1. Necesitas **Python 3.10 – 3.13** ([python.org](https://www.python.org/downloads/), marca *Add python.exe to PATH*).
   Recomendado también **Node.js** ([nodejs.org](https://nodejs.org)): yt-dlp lo usa para descifrar YouTube.
2. Descarga el repositorio (botón verde *Code → Download ZIP*, o `git clone`).
3. Doble clic en **`Instalar.bat`** (solo la primera vez, tarda unos minutos). Al terminar crea el icono **Taller** en el Escritorio.
4. A partir de ahí, doble clic en el icono **Taller**: se abre `http://localhost:5077` sin ventanas negras.
   Si ya estaba encendido, solo abre la página. Para cerrarlo, botón **⏻ Apagar taller** en el menú.

¿Has movido la carpeta o se ha borrado el icono? Abre `Crear acceso directo.bat`.
`Iniciar Taller.bat` sigue disponible: abre el taller con su ventana negra, útil para ver errores.

ffmpeg viene incluido (paquete `imageio-ffmpeg`); si ya tienes uno instalado en el PATH se usa ese.
Al arrancar, el taller actualiza yt-dlp solo en segundo plano, porque YouTube cambia a menudo.

## Mac / Linux

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python app.py
```

## Notas

- La primera vez que quitas un fondo se descarga el modelo (~170 MB) a `~/.u2net`.
- Cambia el puerto con la variable `TALLER_PUERTO`.
- El servidor solo escucha en `127.0.0.1`: nadie de fuera puede usarlo.
- Descarga solo contenido que tengas derecho a guardar.

## Añadir herramientas

- Página: `static/index.html` (una `<section class="vista">` por herramienta + enlace en el menú).
- Lógica del navegador: `static/app.js`.
- Lo que necesite Python/ffmpeg: una ruta `/api/...` en `app.py` (usa `nuevo_trabajo()` para tareas largas con barra de progreso).
