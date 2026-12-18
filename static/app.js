// ============================================================ utilidades
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

async function api(url, opts = {}) {
  const r = await fetch(url, opts);
  const tipo = r.headers.get("content-type") || "";
  const datos = tipo.includes("json") ? await r.json() : await r.blob();
  if (!r.ok) throw new Error((datos && datos.error) || `Error ${r.status}`);
  return datos;
}
const postJSON = (url, cuerpo) => api(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) });

function hms(s) {
  s = Math.max(0, +s || 0);
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), seg = (s % 60).toFixed(1).padStart(4, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${seg}` : `${m}:${seg}`;
}
function aSegundos(txt) {
  return String(txt || "").trim().replace(",", ".").split(":").reduce((t, p) => t * 60 + (parseFloat(p) || 0), 0);
}

// zona para soltar archivos (clic, arrastrar y opcionalmente pegar)
function zonaSoltar(el, alRecibir, { pegar = false } = {}) {
  const input = $("input[type=file]", el);
  el.addEventListener("click", () => input.click());
  input.addEventListener("change", () => { if (input.files.length) alRecibir([...input.files]); input.value = ""; });
  el.addEventListener("dragover", e => { e.preventDefault(); el.classList.add("encima"); });
  el.addEventListener("dragleave", () => el.classList.remove("encima"));
  el.addEventListener("drop", e => {
    e.preventDefault(); el.classList.remove("encima");
    if (e.dataTransfer.files.length) alRecibir([...e.dataTransfer.files]);
  });
  if (pegar) document.addEventListener("paste", e => {
    if (!el.closest(".vista").classList.contains("visible")) return;
    const fs = [...e.clipboardData.files].filter(f => f.type.startsWith("image/"));
    if (fs.length) alRecibir(fs);
  });
}

// tarjeta de trabajo con barra que consulta al servidor
function tarjetaTrabajo(contenedor, titulo) {
  const el = document.createElement("div");
  el.className = "trabajo";
  el.innerHTML = `<div class="cab"><span class="nombre"></span><span class="accion"></span></div>
    <div class="msg">Subiendo…</div><div class="barra"><div></div></div>`;
  $(".nombre", el).textContent = titulo;
  contenedor.prepend(el);
  return {
    el,
    mensaje(m) { $(".msg", el).textContent = m; },
    fallo(m) { el.className = "trabajo error"; $(".msg", el).textContent = m; },
    async seguir(id) {
      for (;;) {
        await new Promise(r => setTimeout(r, 700));
        let t;
        try { t = await api(`/api/trabajo/${id}`); } catch { continue; }
        $(".barra div", el).style.width = `${t.progreso}%`;
        $(".msg", el).textContent = t.estado === "error" ? t.error : `${t.mensaje}${t.estado === "trabajando" && t.progreso ? ` · ${Math.round(t.progreso)}%` : ""}`;
        if (t.estado === "listo") {
          el.classList.add("listo");
          $(".nombre", el).textContent = t.nombre;
          $(".msg", el).textContent = "¡Listo! También está en la carpeta «salida».";
          $(".accion", el).innerHTML = `<a class="boton" href="/api/trabajo/${id}/archivo">Guardar</a>`;
          return t;
        }
        if (t.estado === "error") { el.classList.add("error"); return t; }
      }
    },
  };
}

// ============================================================ navegación
function irA() {
  const id = (location.hash || "#inicio").slice(1);
  const vista = document.getElementById(id) || $("#inicio");
  document.querySelectorAll(".vista").forEach(v => v.classList.toggle("visible", v === vista));
  document.querySelectorAll("nav a").forEach(a => a.classList.toggle("activo", a.dataset.ir === vista.id));
}
addEventListener("hashchange", irA);
irA();

$("#apagar").onclick = async () => {
  if (!confirm("¿Apagar el taller? Las descargas o conversiones en marcha se cortarán.")) return;
  await api("/api/apagar", { method: "POST" }).catch(() => {});
  document.body.innerHTML = `<main style="display:grid;place-items:center;height:100vh;text-align:center">
    <div><h1>Taller apagado</h1><p class="sub">Ya puedes cerrar esta pestaña. Para volver, abre el icono «Taller» del Escritorio.</p></div></main>`;
};
$("#abrirCarpeta").onclick = () => api("/api/abrir-carpeta", { method: "POST" }).catch(() => {});

api("/api/estado").then(e => {
  const avisos = [];
  if (!e.ffmpeg) avisos.push("No encuentro ffmpeg: convertir, recortar y YouTube no funcionarán. Ejecuta «Instalar.bat».");
  if (!e.ytdlp) avisos.push("Falta yt-dlp. Ejecuta «Instalar.bat».");
  if (!e.rembg) avisos.push("Falta el quitador de fondos. Ejecuta «Instalar.bat».");
  if (!e.js.length) avisos.push("Para YouTube conviene tener Node.js o Deno instalado.");
  $("#avisos").innerHTML = avisos.map(a => `<p>⚠ ${esc(a)}</p>`).join("");
}).catch(() => { $("#avisos").innerHTML = "<p>⚠ El servidor no responde. Abre «Iniciar Taller.bat».</p>"; });

// ============================================================ YouTube
(() => {
  const tipo = $("#ytTipo"), calidad = $("#ytCalidad"), formato = $("#ytFormato");
  let alturas = [2160, 1440, 1080, 720, 480, 360];

  function rellenar() {
    if (tipo.value === "audio") {
      calidad.innerHTML = ["320", "256", "192", "128"].map(k => `<option value="${k}">${k} kbps</option>`).join("");
      formato.innerHTML = ["mp3", "m4a", "wav", "flac", "opus"].map(f => `<option>${f}</option>`).join("");
    } else {
      const nombre = h => h >= 2160 ? `${h}p (4K)` : h >= 1440 ? `${h}p (2K)` : `${h}p`;
      calidad.innerHTML = `<option value="max">La máxima</option>` +
        alturas.map(h => `<option value="${h}" ${h === 1080 ? "selected" : ""}>${nombre(h)}</option>`).join("");
      formato.innerHTML = ["mp4", "webm", "mkv"].map(f => `<option>${f}</option>`).join("");
    }
  }
  tipo.onchange = rellenar;
  rellenar();

  const trozo = $("#ytTrozo");
  trozo.onchange = () => {
    $("#ytDesdeL").classList.toggle("oculto", !trozo.checked);
    $("#ytHastaL").classList.toggle("oculto", !trozo.checked);
    if (trozo.checked) $("#ytDesde").focus();
  };

  $("#ytBuscar").onclick = async () => {
    const url = $("#ytUrl").value.trim();
    const ficha = $("#ytInfo");
    if (!url) return;
    ficha.classList.remove("oculto");
    ficha.innerHTML = `<div class="cargando"></div><p>Buscando el vídeo…</p>`;
    try {
      const i = await postJSON("/api/youtube/info", { url });
      if (i.alturas.length) alturas = i.alturas.filter(h => h >= 144);
      rellenar();
      ficha.innerHTML = `${i.miniatura ? `<img src="${esc(i.miniatura)}" alt="">` : ""}
        <div><h3>${esc(i.titulo)}</h3><p>${esc(i.canal || "")}${i.duracion ? " · " + hms(i.duracion).replace(/\.\d$/, "") : ""}</p>
        <p>Calidad máxima disponible: ${i.alturas[0] ? i.alturas[0] + "p" : "—"}</p></div>`;
    } catch (e) {
      ficha.innerHTML = `<p class="mal">${esc(e.message)}</p>`;
    }
  };
  $("#ytUrl").addEventListener("keydown", e => { if (e.key === "Enter") $("#ytBuscar").click(); });

  $("#ytDescargar").onclick = async () => {
    const url = $("#ytUrl").value.trim();
    if (!url) return $("#ytUrl").focus();
    const pedido = { url, tipo: tipo.value, calidad: calidad.value, formato: formato.value };
    let titulo = $("#ytInfo h3")?.textContent || url;
    if (trozo.checked) {
      const desde = $("#ytDesde").value.trim(), hasta = $("#ytHasta").value.trim();
      if (!hasta) return $("#ytHasta").focus();
      Object.assign(pedido, { desde: desde || "0", hasta });
      titulo += ` (${desde || "0:00"} → ${hasta})`;
    }
    const t = tarjetaTrabajo($("#ytTrabajos"), titulo);
    try {
      const { id } = await postJSON("/api/youtube/descargar", pedido);
      t.seguir(id);
    } catch (e) { t.fallo(e.message); }
  };
})();

// ============================================================ quitar fondo
(() => {
  const res = $("#fondoResultados");
  let cola = Promise.resolve();

  function conColor(blob) {
    return new Promise(ok => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement("canvas");
        c.width = img.width; c.height = img.height;
        const x = c.getContext("2d");
        x.fillStyle = $("#fondoColor").value; x.fillRect(0, 0, c.width, c.height);
        x.drawImage(img, 0, 0);
        c.toBlob(ok, "image/png");
      };
      img.src = URL.createObjectURL(blob);
    });
  }

  function procesar(archivo) {
    const tarjeta = document.createElement("div");
    tarjeta.className = "resultado";
    tarjeta.innerHTML = `<div class="img cuadros"><div class="cargando"></div></div><div class="msg"></div>`;
    $(".msg", tarjeta).textContent = archivo.name;
    res.prepend(tarjeta);
    cola = cola.then(async () => {
      $(".msg", tarjeta).textContent = `${archivo.name} · recortando…`;
      const fd = new FormData();
      fd.append("imagen", archivo);
      fd.append("modelo", $("#fondoModelo").value);
      fd.append("recortar", $("#fondoRecortar").checked ? "1" : "0");
      fd.append("suavizar", $("#fondoSuavizar").checked ? "1" : "0");
      try {
        let blob = await api("/api/quitar-fondo", { method: "POST", body: fd });
        if ($("#fondoColorOn").checked) blob = await conColor(blob);
        const url = URL.createObjectURL(blob);
        const nombre = archivo.name.replace(/\.[^.]+$/, "") + " (sin fondo).png";
        $(".img", tarjeta).innerHTML = `<img src="${url}" alt="">`;
        $(".msg", tarjeta).innerHTML = `<a class="boton" download="${esc(nombre)}" href="${url}">Guardar PNG</a>`;
      } catch (e) {
        $(".img", tarjeta).innerHTML = "";
        $(".msg", tarjeta).innerHTML = `<span style="color:var(--mal)">${esc(e.message)}</span>`;
      }
    });
  }
  zonaSoltar($("#fondoSoltar"), fs => fs.filter(f => f.type.startsWith("image/")).forEach(procesar), { pegar: true });
})();

// ============================================================ texturas PSX
(() => {
  const ids = ["psxTam", "psxTamOtro", "psxForma", "psxEscala", "psxColores", "psx15", "psxTramado", "psxFuerza",
    "psxBrillo", "psxContraste", "psxSat", "psxAlfa", "psxMosaico", "psxZoom"];
  const el = Object.fromEntries(ids.map(i => [i, document.getElementById(i)]));
  const porDefecto = Object.fromEntries(ids.map(i => [i, el[i].type === "checkbox" ? el[i].checked : el[i].value]));
  const lienzo = $("#psxCanvas"), tile = $("#psxTile");
  let fuente = null, nombre = "textura", espera = 0;

  const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(v => (v + 0.5) / 16 - 0.5);
  const BAYER2 = [0, 2, 3, 1].map(v => (v + 0.5) / 4 - 0.5);

  function cargar(archivo) {
    if (!archivo || !archivo.type.startsWith("image/")) return;
    nombre = archivo.name.replace(/\.[^.]+$/, "");
    const img = new Image();
    img.onload = () => { fuente = img; $("#psxZona").classList.remove("oculto"); $("#psxOriginal").src = img.src; dibujar(); };
    img.src = URL.createObjectURL(archivo);
  }
  zonaSoltar($("#psxSoltar"), fs => cargar(fs[0]), { pegar: true });

  // reduce la imagen con varios pasos a la mitad para que «suave» quede limpio
  function reducir(img, w, h, sx, sy, sw, sh, suave) {
    let c = document.createElement("canvas"), x = c.getContext("2d");
    if (!suave) {
      c.width = w; c.height = h; x.imageSmoothingEnabled = false;
      x.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
      return c;
    }
    let cw = sw, ch = sh;
    c.width = cw; c.height = ch; x.drawImage(img, sx, sy, sw, sh, 0, 0, cw, ch);
    while (cw / 2 >= w && ch / 2 >= h) {
      const n = document.createElement("canvas");
      n.width = Math.round(cw / 2); n.height = Math.round(ch / 2);
      const nx = n.getContext("2d"); nx.imageSmoothingQuality = "high";
      nx.drawImage(c, 0, 0, n.width, n.height);
      c = n; cw = n.width; ch = n.height;
    }
    const f = document.createElement("canvas"); f.width = w; f.height = h;
    const fx = f.getContext("2d"); fx.imageSmoothingQuality = "high";
    fx.drawImage(c, 0, 0, w, h);
    return f;
  }

  // corte por la mediana: saca una paleta de n colores
  function paleta(px, n) {
    let cajas = [px];
    while (cajas.length < n) {
      let mejor = -1, puntos = -1, canal = 0;
      cajas.forEach((caja, i) => {
        if (caja.length < 2) return;
        const mn = [255, 255, 255], mx = [0, 0, 0];
        for (const p of caja) for (let k = 0; k < 3; k++) { if (p[k] < mn[k]) mn[k] = p[k]; if (p[k] > mx[k]) mx[k] = p[k]; }
        const r = [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]];
        const k = r.indexOf(Math.max(...r));
        const s = r[k] * Math.sqrt(caja.length);
        if (r[k] > 0 && s > puntos) { puntos = s; mejor = i; canal = k; }
      });
      if (mejor < 0) break;
      const caja = cajas[mejor].sort((a, b) => a[canal] - b[canal]);
      const mitad = caja.length >> 1;
      cajas.splice(mejor, 1, caja.slice(0, mitad), caja.slice(mitad));
    }
    return cajas.map(c => {
      const s = [0, 0, 0];
      for (const p of c) { s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; }
      return s.map(v => Math.round(v / c.length));
    });
  }

  const a15 = v => { const q = Math.round(Math.max(0, Math.min(255, v)) / 255 * 31); return (q << 3) | (q >> 2); };

  function dibujar() {
    if (!fuente) return;
    const lado = el.psxTam.value === "otro" ? Math.max(4, Math.min(1024, +el.psxTamOtro.value || 64)) : +el.psxTam.value;
    el.psxTamOtro.classList.toggle("oculto", el.psxTam.value !== "otro");
    let sx = 0, sy = 0, sw = fuente.naturalWidth, sh = fuente.naturalHeight, w, h;
    if (el.psxForma.value === "ajustar") {
      const k = lado / Math.max(sw, sh);
      w = Math.max(1, Math.round(sw * k)); h = Math.max(1, Math.round(sh * k));
    } else {
      w = h = lado;
      if (el.psxForma.value === "cuadrado") {
        const m = Math.min(sw, sh); sx = (sw - m) / 2; sy = (sh - m) / 2; sw = sh = m;
      }
    }
    const peq = reducir(fuente, w, h, sx, sy, sw, sh, el.psxEscala.value === "suave");
    const ctx = peq.getContext("2d");
    const datos = ctx.getImageData(0, 0, w, h), d = datos.data;

    // ajustes de brillo, contraste y saturación
    const br = +el.psxBrillo.value * 2, ct = (+el.psxContraste.value + 100) / 100, st = (+el.psxSat.value + 100) / 100;
    const muestras = [];
    for (let i = 0; i < d.length; i += 4) {
      let r = d[i], g = d[i + 1], b = d[i + 2];
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      r = l + (r - l) * st; g = l + (g - l) * st; b = l + (b - l) * st;
      r = (r - 128) * ct + 128 + br; g = (g - 128) * ct + 128 + br; b = (b - 128) * ct + 128 + br;
      d[i] = r; d[i + 1] = g; d[i + 2] = b; // Uint8Clamped recorta solo
      if (d[i + 3] > 127) muestras.push([d[i], d[i + 1], d[i + 2]]);
    }

    const nColores = +el.psxColores.value, limitar = nColores <= 256, de15 = el.psx15.checked;
    let pal = null;
    if (limitar && muestras.length) {
      pal = paleta(muestras, nColores);
      if (de15) pal = pal.map(c => c.map(a15));
    }
    const matriz = el.psxTramado.value === "bayer4" ? BAYER4 : el.psxTramado.value === "bayer2" ? BAYER2 : null;
    const lm = matriz === BAYER2 ? 2 : 4;
    const fuerza = +el.psxFuerza.value / 100;
    const salto = pal ? Math.min(96, 255 / Math.cbrt(nColores)) : 8; // distancia entre niveles de color
    const cache = new Map();

    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
      if (el.psxAlfa.checked) d[i + 3] = d[i + 3] > 127 ? 255 : 0;
      let r = d[i], g = d[i + 1], b = d[i + 2];
      if (matriz && fuerza > 0) {
        const o = matriz[(y % lm) * lm + (x % lm)] * salto * fuerza * 2;
        r += o; g += o; b += o;
      }
      if (pal) {
        r = Math.max(0, Math.min(255, r)); g = Math.max(0, Math.min(255, g)); b = Math.max(0, Math.min(255, b));
        const clave = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
        let c = cache.get(clave);
        if (!c) {
          let md = Infinity;
          for (const p of pal) {
            const dr = p[0] - r, dg = p[1] - g, db = p[2] - b, dd = dr * dr * 2 + dg * dg * 4 + db * db * 3;
            if (dd < md) { md = dd; c = p; }
          }
          cache.set(clave, c);
        }
        d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2];
      } else if (de15) {
        d[i] = a15(r); d[i + 1] = a15(g); d[i + 2] = a15(b);
      } else { d[i] = r; d[i + 1] = g; d[i + 2] = b; }
    }
    ctx.putImageData(datos, 0, 0);

    lienzo.width = w; lienzo.height = h;
    lienzo.getContext("2d").drawImage(peq, 0, 0);
    zoom();
    const usados = pal ? pal.length : "todos los";
    $("#psxInfo").textContent = `${w}×${h} px · ${usados} colores${de15 ? " · 15 bits" : ""}`;
    if (el.psxMosaico.checked) tile.style.backgroundImage = `url(${lienzo.toDataURL()})`;
  }

  function zoom() {
    const z = +el.psxZoom.value, mosaico = el.psxMosaico.checked;
    lienzo.style.width = `${lienzo.width * z}px`;
    lienzo.classList.toggle("oculto", mosaico);
    tile.classList.toggle("oculto", !mosaico);
    tile.style.width = `${lienzo.width * z * 3}px`;
    tile.style.height = `${lienzo.height * z * 3}px`;
    tile.style.backgroundSize = `${lienzo.width * z}px ${lienzo.height * z}px`;
  }

  function etiquetas() {
    $("#psxColoresV").textContent = +el.psxColores.value > 256 ? "sin límite" : el.psxColores.value;
    $("#psxFuerzaV").textContent = `${el.psxFuerza.value}%`;
    $("#psxBrilloV").textContent = el.psxBrillo.value;
    $("#psxContrasteV").textContent = el.psxContraste.value;
    $("#psxSatV").textContent = el.psxSat.value;
  }
  function pedir() { etiquetas(); cancelAnimationFrame(espera); espera = requestAnimationFrame(dibujar); }

  ids.forEach(i => el[i].addEventListener("input", i === "psxZoom" ? zoom : pedir));
  etiquetas();

  $("#psxReset").onclick = () => {
    ids.forEach(i => { if (el[i].type === "checkbox") el[i].checked = porDefecto[i]; else el[i].value = porDefecto[i]; });
    pedir();
  };

  $("#psxGuardar").onclick = () => {
    const k = +$("#psxExport").value;
    const c = document.createElement("canvas");
    c.width = lienzo.width * k; c.height = lienzo.height * k;
    const x = c.getContext("2d"); x.imageSmoothingEnabled = false;
    x.drawImage(lienzo, 0, 0, c.width, c.height);
    c.toBlob(b => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(b);
      a.download = `${nombre}_psx_${lienzo.width}x${lienzo.height}${k > 1 ? `_x${k}` : ""}.png`;
      a.click();
    }, "image/png");
  };
})();

// ============================================================ convertir
(() => {
  let archivos = [];
  const lista = $("#convLista"), boton = $("#convEmpezar"), formato = $("#convFormato");
  const zona = $("#convSoltar");

  function actualizar() {
    boton.disabled = !archivos.length;
    boton.textContent = archivos.length ? `Convertir ${archivos.length} archivo${archivos.length > 1 ? "s" : ""}` : "Convertir";
    $("b", zona).textContent = archivos.length ? archivos.map(f => f.name).join(", ") : "Arrastra archivos aquí";
    $("#convFpsL").classList.toggle("oculto", formato.value !== "gif");
  }
  formato.onchange = actualizar;
  zonaSoltar(zona, fs => { archivos = fs; actualizar(); });

  boton.onclick = async () => {
    const lote = archivos; archivos = []; actualizar();
    for (const f of lote) {
      const t = tarjetaTrabajo(lista, `${f.name} → ${formato.value}`);
      const fd = new FormData();
      fd.append("archivo", f);
      fd.append("formato", formato.value);
      fd.append("calidad", $("#convCalidad").value);
      fd.append("ancho", $("#convAncho").value);
      fd.append("fps", $("#convFps").value);
      try {
        const { id } = await api("/api/convertir", { method: "POST", body: fd });
        t.seguir(id);
      } catch (e) { t.fallo(e.message); }
    }
  };
})();

// ============================================================ recortar
(() => {
  let archivo = null, medio = null, parar = null;
  const ini = $("#recInicio"), fin = $("#recFin");

  zonaSoltar($("#recSoltar"), fs => {
    archivo = fs[0];
    const esVideo = archivo.type.startsWith("video/") || /\.(mp4|mkv|webm|mov|avi)$/i.test(archivo.name);
    medio = document.createElement(esVideo ? "video" : "audio");
    medio.controls = true; medio.src = URL.createObjectURL(archivo);
    medio.onloadedmetadata = () => { ini.value = hms(0); fin.value = hms(medio.duration); };
    medio.ontimeupdate = () => { if (parar !== null && medio.currentTime >= parar) { medio.pause(); parar = null; } };
    $("#recMedio").replaceChildren(medio);
    $("#recZona").classList.remove("oculto");
    $("b", $("#recSoltar")).textContent = archivo.name;
  });

  $("#recMarcaIni").onclick = () => { if (medio) ini.value = hms(medio.currentTime); };
  $("#recMarcaFin").onclick = () => { if (medio) fin.value = hms(medio.currentTime); };
  $("#recProbar").onclick = () => {
    if (!medio) return;
    medio.currentTime = aSegundos(ini.value); parar = aSegundos(fin.value) || null; medio.play();
  };
  $("#recEmpezar").onclick = async () => {
    if (!archivo) return;
    const t = tarjetaTrabajo($("#recTrabajos"), `${archivo.name} (${ini.value} → ${fin.value})`);
    const fd = new FormData();
    fd.append("archivo", archivo);
    fd.append("inicio", aSegundos(ini.value));
    fd.append("fin", aSegundos(fin.value));
    fd.append("rapido", $("#recRapido").checked ? "1" : "0");
    try {
      const { id } = await api("/api/recortar", { method: "POST", body: fd });
      t.seguir(id);
    } catch (e) { t.fallo(e.message); }
  };
})();
