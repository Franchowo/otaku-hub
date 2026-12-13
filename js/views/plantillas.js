// =====================================================================
// PLANTILLAS PARA YOUTUBE
// ---------------------------------------------------------------------
// A partir del CSV del ranking exportado (columnas "#", "Anime", "Song")
// crea una imagen 1920×1080 con fondo transparente por puesto:
// - Cuadro arriba a la izquierda: posición.
// - Barra superior: "Canción" by Artista (columna Song tal cual).
// - Cuadro arriba a la derecha: TEMPORADA AÑO.
// - Marco abajo a la izquierda: portada del anime (AniList).
// - Ficha central: TÍTULO, línea en blanco, STUDIO: …, EPISODES: … (AniList;
//   UNKNOWN si no se sabe).
// Las plantillas vacías (assets/plantillas/*.png) ya tienen el interior
// transparente: se dibujan tal cual y encima se ponen portada y textos.
// =====================================================================

const PLANTILLA_W = 1920;
const PLANTILLA_H = 1080;
const PLANTILLA_FONT = 'Barlow';
const PLANTILLAS_KEY = 'plantillas_youtube_v1';
const PLANTILLA_TEMPLATES = {
    general: { label: 'General (negra)', season: null },
    winter: { label: 'Invierno · WINTER (azul)', season: 'WINTER' },
    spring: { label: 'Primavera · SPRING (roja)', season: 'SPRING' },
    summer: { label: 'Verano · SUMMER (naranja)', season: 'SUMMER' },
    fall: { label: 'Otoño · FALL (verde)', season: 'FALL' }
};
// Medidas en píxeles de las plantillas (1920×1080).
const PLANTILLA_LAYOUT = {
    pos: { x: 93, y: 92, w: 180, h: 180 },
    song: { x: 309, y: 92, w: 1133, h: 47 },
    season: { x: 1485, y: 92, w: 345, h: 75 },
    cover: { x: 55, y: 639, w: 247, h: 386 },
    card: { x: 400, y: 762, w: 1041, h: 225 }
};

let plantillas = readStoredJSON(PLANTILLAS_KEY, null) || { template: 'general', year: new Date().getFullYear(), rows: [], file: '' };
const plantillaImages = {}; // plantilla → Image
const plantillaCovers = {}; // url → ImageBitmap | null

function savePlantillas() {
    try {
        localStorage.setItem(PLANTILLAS_KEY, JSON.stringify(plantillas));
    } catch (e) {
        /* almacenamiento lleno o bloqueado */
    }
}

// --- CSV ---
// Admite comas o punto y coma (Excel en español) y comillas dobles escapadas.
function parseCsv(text) {
    text = String(text || '').replace(/^\ufeff/, '');
    const firstLine = text.split(/\r?\n/)[0] || '';
    const delim = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
    const rows = [];
    let row = [],
        field = '',
        quoted = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (quoted) {
            if (ch === '"') {
                if (text[i + 1] === '"') {
                    field += '"';
                    i++;
                } else quoted = false;
            } else field += ch;
        } else if (ch === '"') quoted = true;
        else if (ch === delim) {
            row.push(field);
            field = '';
        } else if (ch === '\n' || ch === '\r') {
            if (ch === '\r' && text[i + 1] === '\n') i++;
            row.push(field);
            rows.push(row);
            row = [];
            field = '';
        } else field += ch;
    }
    if (field !== '' || row.length) {
        row.push(field);
        rows.push(row);
    }
    return rows.filter(r => r.some(c => String(c).trim() !== ''));
}

// Filas del ranking: [{ pos, anime, song }]. Busca las columnas por su
// cabecera ("#", "Anime", "Song"); sin cabecera usa A, B y C.
function parseRankingCsv(text) {
    const rows = parseCsv(text);
    if (!rows.length) return [];
    const head = rows[0].map(h => String(h).trim().toLowerCase());
    let iPos = head.indexOf('#'),
        iAnime = head.indexOf('anime'),
        iSong = head.indexOf('song');
    let body = rows;
    if (iAnime !== -1) body = rows.slice(1);
    else {
        iPos = 0;
        iAnime = 1;
        iSong = 2;
    }
    return body
        .map((r, i) => ({
            pos: parseInt(r[iPos], 10) || i + 1,
            anime: String(r[iAnime] || '').trim(),
            song: iSong === -1 ? '' : String(r[iSong] || '').trim()
        }))
        .filter(r => r.anime);
}

// "OTAKU HUB · Ranking de openings · Otoño 2026 · … .csv" → { template: 'fall', year: 2026 }
function guessSeasonFromName(name) {
    const m = String(name || '')
        .toLowerCase()
        .match(/(invierno|primavera|verano|oto[ñn]o|winter|spring|summer|fall|autumn)\s*(\d{4})/);
    if (!m) return null;
    const map = { invierno: 'winter', winter: 'winter', primavera: 'spring', spring: 'spring', verano: 'summer', summer: 'summer' };
    return { template: map[m[1]] || 'fall', year: parseInt(m[2], 10) };
}

async function loadPlantillasCsv(file) {
    if (!file) return;
    const input = document.getElementById('plantillasCsv');
    let text;
    try {
        text = await file.text();
    } catch (e) {
        return toast('No se pudo leer el archivo.', { type: 'error' });
    } finally {
        if (input) input.value = '';
    }
    const rows = parseRankingCsv(text);
    if (!rows.length) {
        return toast('El CSV no tiene filas con las columnas "#", "Anime" y "Song".', { type: 'error' });
    }
    const guess = guessSeasonFromName(file.name);
    plantillas = {
        template: guess ? guess.template : plantillas.template || 'general',
        year: guess ? guess.year : plantillas.year || new Date().getFullYear(),
        file: file.name,
        rows: rows.map(r => ({ ...r, studio: '', episodes: '', seasonLabel: '', cover: '', found: false }))
    };
    savePlantillas();
    renderPlantillas();
    await enrichPlantillasFromAnilist();
}

// --- Corte: cuántos puestos entran (plantillas y vídeo) ---
// Por orden: lo que elijas aquí, el «Top N» del nombre del CSV (lo pone el
// ranker al exportar), top 20 en openings / top 15 en endings, o todos.
function plantillasMaxPos() {
    return plantillas.rows.reduce((m, r) => Math.max(m, Number(r.pos) || 0), 0);
}

function plantillasDefaultTop() {
    const name = plantillas.file || '';
    const m = name.match(/\btop\s*(\d{1,4})\b/i);
    if (m) return parseInt(m[1], 10);
    return /ending/i.test(name) ? 15 : /opening/i.test(name) ? 20 : plantillasMaxPos();
}

function plantillasTopCount() {
    const max = plantillasMaxPos();
    if (!max) return 0;
    const n = parseInt(plantillas.top, 10) || plantillasDefaultTop();
    return Math.max(1, Math.min(n, max));
}

// Filas que entran en el top, con su índice en plantillas.rows.
function plantillasTopRows() {
    const top = plantillasTopCount();
    return plantillas.rows.map((r, i) => ({ r, i })).filter(({ r }) => Number(r.pos) >= 1 && Number(r.pos) <= top);
}

function setPlantillasTop(value) {
    plantillas.top = String(value).trim() === '' ? '' : Number(value);
    savePlantillas();
    renderPlantillas();
}

// --- AniList: estudio, episodios, temporada y portada ---
// 1) Si el ranking se hizo en esta app, su ID de AniList (exacto, 50 por
//    consulta). 2) Si no, búsqueda por nombre y, si no sale, con variantes.
// Si AniList pide una pausa (límite de peticiones) se espera y se sigue.
const PLANTILLA_MEDIA_FIELDS = 'id episodes season seasonYear coverImage { extraLarge large } studios(isMain: true) { nodes { name } }';

// anime → ID de AniList del ranking guardado en este dispositivo.
function rankerAnilistIds() {
    const map = {};
    const items = typeof state !== 'undefined' && state && Array.isArray(state.items) ? state.items : [];
    items.forEach(i => {
        if (i.anime && i.anilistId) map[String(i.anime).toLowerCase()] = i.anilistId;
    });
    return map;
}

async function plantillasAnilist(query, vars, status) {
    try {
        return await fetchAnilist(query, vars, {
            retries: 3,
            priority: 'high',
            onWait: secs => {
                if (status) status.textContent = `AniList pide una pausa (límite de peticiones). Sigo en ${secs} s…`;
            }
        });
    } catch (e) {
        return null;
    }
}

let plantillasEnriching = false;

async function retryPlantillasAnilist() {
    if (plantillasEnriching) return;
    plantillasEnriching = true;
    renderPlantillas();
    try {
        await enrichPlantillasFromAnilist(true);
    } finally {
        plantillasEnriching = false;
        renderPlantillas();
    }
}

async function enrichPlantillasFromAnilist(onlyMissing = false) {
    const rows = plantillas.rows;
    const names = [...new Set(rows.filter(r => !onlyMissing || !r.found).map(r => r.anime))];
    const status = document.getElementById('plantillasStatus');
    const info = {};
    if (!names.length) return;
    // 1) Por ID (del ranking de este dispositivo).
    const known = rankerAnilistIds();
    const byId = names.filter(n => known[n.toLowerCase()]);
    for (let i = 0; i < byId.length; i += 50) {
        if (status) status.textContent = `Buscando datos en AniList… ${Math.min(i + 50, byId.length)}/${names.length}`;
        const chunk = byId.slice(i, i + 50);
        const json = await plantillasAnilist(
            `query($ids: [Int]) { Page(page: 1, perPage: 50) { media(id_in: $ids, type: ANIME) { ${PLANTILLA_MEDIA_FIELDS} } } }`,
            { ids: chunk.map(n => known[n.toLowerCase()]) },
            status
        );
        const media = json?.data?.Page?.media || [];
        chunk.forEach(n => {
            const m = media.find(x => x.id === known[n.toLowerCase()]);
            if (m) info[n] = m;
        });
    }
    // 2) Por nombre: tal cual y, si no sale, sin adornos / con «2» en vez de «II».
    const variants = [
        n => n,
        n => (typeof titleVariant === 'function' ? titleVariant(n) : null),
        n => (typeof romanToArabic === 'function' && romanToArabic(n) !== n ? romanToArabic(n) : null)
    ];
    for (const variant of variants) {
        const pending = names
            .filter(n => !info[n])
            .map(n => [n, variant(n)])
            .filter(([, q]) => q);
        for (let i = 0; i < pending.length; i += 10) {
            if (status) status.textContent = `Buscando datos en AniList… ${Object.keys(info).length}/${names.length}`;
            const batch = pending.slice(i, i + 10);
            const defs = batch.map((_, k) => `$s${k}: String`).join(', ');
            const body = batch
                .map((_, k) => `q${k}: Page(page: 1, perPage: 1) { media(search: $s${k}, type: ANIME) { ${PLANTILLA_MEDIA_FIELDS} } }`)
                .join(' ');
            const vars = {};
            batch.forEach(([, q], k) => {
                vars[`s${k}`] = q;
            });
            const json = await plantillasAnilist(`query(${defs}) { ${body} }`, vars, status);
            batch.forEach(([n], k) => {
                const m = json?.data?.[`q${k}`]?.media?.[0];
                if (m) info[n] = m;
            });
        }
    }
    rows.forEach(r => {
        const m = info[r.anime];
        if (!m) return;
        r.found = true;
        r.studio = (m.studios?.nodes || [])
            .map(s => s.name)
            .filter(Boolean)
            .join(', ');
        r.episodes = m.episodes ? String(m.episodes) : '';
        r.seasonLabel = m.season && m.seasonYear ? `${m.season} ${m.seasonYear}` : '';
        r.cover = m.coverImage?.extraLarge || m.coverImage?.large || '';
    });
    savePlantillas();
    const missing = rows.filter(r => !r.found).length;
    if (status) {
        status.textContent = missing
            ? `${rows.length} plantillas. ${missing} sin datos de AniList: complétalos a mano.`
            : `${rows.length} plantillas listas.`;
    }
    renderPlantillas();
}

// --- Dibujo ---
function loadPlantillaImage(template) {
    if (!plantillaImages[template]) {
        plantillaImages[template] = new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error('No se pudo cargar la plantilla ' + template));
            img.src = `assets/plantillas/${template}.png`;
        });
    }
    return plantillaImages[template];
}

// La portada se pide con CORS (y sin la caché del Service Worker, que puede
// guardarla "opaca") para poder exportar el lienzo.
// La que hayas puesto a mano (URL o archivo subido) manda sobre la de AniList.
const plantillaCoverUrl = row => row.coverOverride || row.cover || '';

async function loadPlantillaCover(url) {
    if (!url) return null;
    if (!(url in plantillaCovers)) {
        plantillaCovers[url] = (async () => {
            try {
                // Un archivo subido (data:) se lee tal cual; a una URL se le añade
                // «nocache» para no recibir la copia opaca del Service Worker.
                const src = url.startsWith('data:') ? url : url + (url.includes('?') ? '&' : '?') + 'nocache=1';
                const res = await fetch(src, { mode: 'cors' });
                if (!res.ok) return null;
                return await createImageBitmap(await res.blob());
            } catch (e) {
                return null;
            }
        })();
    }
    return plantillaCovers[url];
}

async function plantillaFontsReady() {
    try {
        await Promise.all([document.fonts.load(`700 40px ${PLANTILLA_FONT}`), document.fonts.load(`600 24px ${PLANTILLA_FONT}`)]);
    } catch (e) {
        /* se usará la fuente de reserva */
    }
}

const plantillaFont = (weight, size) => `${weight} ${size}px ${PLANTILLA_FONT}, 'Arial Narrow', Arial, sans-serif`;

// Escribe el texto reduciendo el tamaño hasta que quepa en maxW.
function plantillaText(ctx, text, { x, y, maxW, size, min = 14, weight = 700, align = 'left' }) {
    let s = size;
    ctx.font = plantillaFont(weight, s);
    while (s > min && ctx.measureText(text).width > maxW) {
        s -= 1;
        ctx.font = plantillaFont(weight, s);
    }
    let t = text;
    if (ctx.measureText(t).width > maxW) {
        while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
        t += '…';
    }
    ctx.textAlign = align;
    ctx.fillText(t, x, y);
}

function plantillaSeasonLabel(row) {
    const tpl = PLANTILLA_TEMPLATES[plantillas.template] || PLANTILLA_TEMPLATES.general;
    if (row.seasonOverride) return row.seasonOverride.toUpperCase();
    if (tpl.season) return `${tpl.season} ${plantillas.year}`;
    return (row.seasonLabel || '').toUpperCase();
}

function plantillaCardLines(row) {
    return {
        title: row.anime.toUpperCase(),
        studio: `STUDIO: ${(row.studio || 'UNKNOWN').toUpperCase()}`,
        episodes: `EPISODES: ${String(row.episodes || '').trim() || 'UNKNOWN'}`.toUpperCase()
    };
}

// opts.template: otra plantilla que la elegida aquí (el Top global usa la negra).
// opts.badge: { kind: 'up'|'down'|'same'|'new', n, prev } en vez de TEMPORADA AÑO.
// opts.noSeason: sin TEMPORADA AÑO ni cuadro (la versión inicial del Top global).
async function drawPlantilla(canvas, row, scale = 1, opts = {}) {
    const ctx = canvas.getContext('2d');
    canvas.width = Math.round(PLANTILLA_W * scale);
    canvas.height = Math.round(PLANTILLA_H * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, PLANTILLA_W, PLANTILLA_H);
    const [tpl, cover] = await Promise.all([
        loadPlantillaImage(opts.template || plantillas.template),
        loadPlantillaCover(plantillaCoverUrl(row)),
        plantillaFontsReady()
    ]);
    ctx.drawImage(tpl, 0, 0, PLANTILLA_W, PLANTILLA_H);
    const L = PLANTILLA_LAYOUT;

    // Portada: rellena el marco (como object-fit: cover).
    ctx.save();
    ctx.beginPath();
    ctx.rect(L.cover.x, L.cover.y, L.cover.w, L.cover.h);
    ctx.clip();
    if (cover) {
        const k = Math.max(L.cover.w / cover.width, L.cover.h / cover.height);
        const w = cover.width * k,
            h = cover.height * k;
        ctx.drawImage(cover, L.cover.x + (L.cover.w - w) / 2, L.cover.y + (L.cover.h - h) / 2, w, h);
    } else {
        ctx.fillStyle = '#1f1f24';
        ctx.fillRect(L.cover.x, L.cover.y, L.cover.w, L.cover.h);
    }
    ctx.restore();

    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    plantillaText(ctx, String(row.pos), {
        x: L.pos.x + L.pos.w / 2,
        y: L.pos.y + L.pos.h / 2 + 4,
        maxW: L.pos.w - 24,
        size: 92,
        align: 'center'
    });
    if (row.song) {
        plantillaText(ctx, row.song, { x: L.song.x + 26, y: L.song.y + L.song.h / 2 + 1, maxW: L.song.w - 52, size: 24, weight: 600 });
    }
    const season = opts.badge || opts.noSeason ? '' : plantillaSeasonLabel(row);
    if (opts.badge) drawPlantillaBadge(ctx, opts.badge, L.season);
    if (season) {
        plantillaText(ctx, season, {
            x: L.season.x + L.season.w / 2,
            y: L.season.y + L.season.h / 2 + 2,
            maxW: L.season.w - 30,
            size: 44,
            align: 'center'
        });
    }
    // Ficha: título, línea en blanco, STUDIO, EPISODES.
    const lines = plantillaCardLines(row);
    const x = L.card.x + 26,
        maxW = L.card.w - 52;
    plantillaText(ctx, lines.title, { x, y: L.card.y + 43, maxW, size: 33 });
    plantillaText(ctx, lines.studio, { x, y: L.card.y + 137, maxW, size: 33 });
    plantillaText(ctx, lines.episodes, { x, y: L.card.y + 186, maxW, size: 33 });
    return canvas;
}

// Cambio de puesto con su color: ▲ 5 (10) verde, ▼ 3 (2) rojo, = (10) azul, NEW! naranja.
const PLANTILLA_BADGE_COLORS = { up: '#2ee66b', down: '#ff4040', same: '#3d9bff', new: '#ffb02e' };

function drawPlantillaBadge(ctx, badge, box) {
    const color = PLANTILLA_BADGE_COLORS[badge.kind] || '#ffffff';
    const cx = box.x + box.w / 2,
        cy = box.y + box.h / 2 + 2;
    const text = badge.kind === 'new' ? 'NEW!' : badge.kind === 'same' ? `= (${badge.prev})` : `${badge.n} (${badge.prev})`;
    const arrow = badge.kind === 'up' || badge.kind === 'down';
    const tri = 30; // ancho del triángulo (se dibuja: la fuente no siempre trae ▲▼)
    const gap = 14;
    let size = 44;
    ctx.font = plantillaFont(700, size);
    const room = box.w - 30 - (arrow ? tri + gap : 0);
    while (size > 18 && ctx.measureText(text).width > room) {
        size -= 1;
        ctx.font = plantillaFont(700, size);
    }
    const tw = ctx.measureText(text).width;
    const total = tw + (arrow ? tri + gap : 0);
    let x = cx - total / 2;
    ctx.save();
    ctx.fillStyle = color;
    if (arrow) {
        const h = tri * 0.87;
        ctx.beginPath();
        if (badge.kind === 'up') {
            ctx.moveTo(x, cy + h / 2);
            ctx.lineTo(x + tri, cy + h / 2);
            ctx.lineTo(x + tri / 2, cy - h / 2);
        } else {
            ctx.moveTo(x, cy - h / 2);
            ctx.lineTo(x + tri, cy - h / 2);
            ctx.lineTo(x + tri / 2, cy + h / 2);
        }
        ctx.closePath();
        ctx.fill();
        x += tri + gap;
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, cy);
    ctx.restore();
}

function plantillaFileName(row) {
    const width = Math.max(2, String(Math.max(...plantillas.rows.map(r => r.pos))).length);
    return `${String(row.pos).padStart(width, '0')} - ${safeFileName(row.anime)}.png`;
}

async function plantillaBlob(row) {
    const canvas = await drawPlantilla(document.createElement('canvas'), row, 1);
    return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('toBlob'))), 'image/png'));
}

// --- Vista ---
function renderPlantillas() {
    const select = document.getElementById('plantillasTemplate'),
        yearInput = document.getElementById('plantillasYear'),
        list = document.getElementById('plantillasList');
    if (!select || !list) return;
    renderMontaje();
    if (!select.options.length) {
        select.innerHTML = Object.entries(PLANTILLA_TEMPLATES)
            .map(([k, t]) => `<option value="${k}">${esc(t.label)}</option>`)
            .join('');
    }
    select.value = plantillas.template;
    yearInput.value = plantillas.year;
    yearInput.disabled = !PLANTILLA_TEMPLATES[plantillas.template].season;
    const topInput = document.getElementById('plantillasTop');
    if (topInput) {
        topInput.max = plantillasMaxPos() || '';
        topInput.value = plantillas.rows.length ? plantillasTopCount() : '';
        topInput.disabled = !plantillas.rows.length;
    }
    document.getElementById('btn-plantillas-download').disabled = !plantillas.rows.length;
    const retry = document.getElementById('btn-plantillas-retry');
    if (retry) retry.hidden = !plantillas.rows.some(r => !r.found) || plantillasEnriching;
    const topRows = plantillasTopRows();
    document.getElementById('plantillasFile').textContent = plantillas.file
        ? `📄 ${plantillas.file}${topRows.length < plantillas.rows.length ? ` · top ${topRows.length} de ${plantillas.rows.length} puestos` : ''}`
        : '';
    if (!plantillas.rows.length) {
        list.innerHTML = emptyStateHTML({
            art: 'trophy',
            title: 'Sube el CSV de tu ranking',
            text: 'En la hoja exportada: Archivo → Descargar → Valores separados por comas (.csv).'
        });
        return;
    }
    const general = !PLANTILLA_TEMPLATES[plantillas.template].season;
    list.innerHTML = topRows
        .map(
            ({ r, i }) => `
        <div class="plantilla-item" data-index="${i}">
            <canvas class="plantilla-preview" width="480" height="270" aria-label="Vista previa del puesto ${r.pos}"></canvas>
            <div class="plantilla-fields">
                <label>Título <input type="text" value="${esc(r.anime)}" onchange="editPlantilla(${i}, 'anime', this.value)"></label>
                <label>Canción <input type="text" value="${esc(r.song)}" onchange="editPlantilla(${i}, 'song', this.value)"></label>
                <label>Estudio <input type="text" value="${esc(r.studio)}" placeholder="UNKNOWN" onchange="editPlantilla(${i}, 'studio', this.value)"></label>
                <label>Episodios <input type="text" value="${esc(r.episodes)}" placeholder="UNKNOWN" onchange="editPlantilla(${i}, 'episodes', this.value)"></label>
                <label>Inicio del vídeo (s) <input type="text" inputmode="decimal" value="${esc(r.start || '')}" placeholder="auto" onchange="editPlantilla(${i}, 'start', this.value)"></label>
                <div class="plantilla-cover-field">
                    <label>Portada (URL) <input type="url" inputmode="url" value="${esc(r.coverOverride && !r.coverOverride.startsWith('data:') ? r.coverOverride : '')}" placeholder="${r.coverOverride && r.coverOverride.startsWith('data:') ? 'imagen subida' : r.cover ? 'la de AniList' : 'pega el enlace de una imagen'}" onchange="setPlantillaCover(${i}, this.value)"></label>
                    <label class="chip-btn accent-cyan chip-btn--sm plantilla-cover-upload">📁 Subir<input type="file" accept="image/*" onchange="uploadPlantillaCover(${i}, this.files[0]); this.value = ''"></label>
                    ${r.coverOverride ? `<button type="button" class="chip-btn chip-btn--sm" onclick="setPlantillaCover(${i}, '')" aria-label="Volver a la portada de AniList">↺ AniList</button>` : ''}
                </div>
                ${general ? `<label>Temporada <input type="text" value="${esc(r.seasonOverride || r.seasonLabel)}" onchange="editPlantilla(${i}, 'seasonOverride', this.value)"></label>` : ''}
                <button type="button" class="chip-btn accent-cyan chip-btn--sm" onclick="downloadPlantilla(${i})">⬇️ PNG</button>
                ${r.found ? '' : '<span class="plantilla-warn">Sin datos de AniList</span>'}
            </div>
        </div>`
        )
        .join('');
    list.querySelectorAll('.plantilla-item').forEach(el => {
        drawPlantilla(el.querySelector('canvas'), plantillas.rows[Number(el.dataset.index)], 0.25);
    });
}

function editPlantilla(i, field, value) {
    const row = plantillas.rows[i];
    if (!row) return;
    row[field] = String(value).trim();
    savePlantillas();
    const el = document.querySelector(`#plantillasList .plantilla-item[data-index="${i}"] canvas`);
    if (el) drawPlantilla(el, row, 0.25);
}

// Portada a mano: una URL de imagen (o '' para volver a la de AniList).
async function setPlantillaCover(i, value) {
    const row = plantillas.rows[i];
    if (!row) return;
    const url = String(value || '').trim();
    if (url && !/^https?:\/\/\S+$/i.test(url)) return toast('Pega un enlace que empiece por http:// o https://', { type: 'error' });
    if (url && !(await loadPlantillaCover(url))) {
        delete plantillaCovers[url]; // por si la arreglan y lo vuelves a intentar
        return toast(
            'No se pudo cargar esa imagen: puede que esa web no deje usarla desde otras páginas. Prueba con otro enlace o súbela con «📁 Subir».',
            {
                type: 'error',
                duration: 9000
            }
        );
    }
    row.coverOverride = url;
    savePlantillas();
    renderPlantillas();
}

// Imagen desde tu ordenador: se reduce (como mucho 600 px de alto) para que
// quepa en el almacenamiento del navegador; en la plantilla el marco mide 386.
async function uploadPlantillaCover(i, file) {
    const row = plantillas.rows[i];
    if (!row || !file) return;
    try {
        const bmp = await createImageBitmap(file);
        const k = Math.min(1, 600 / bmp.height);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(bmp.width * k);
        canvas.height = Math.round(bmp.height * k);
        canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
        row.coverOverride = canvas.toDataURL('image/jpeg', 0.9);
    } catch (e) {
        return toast('No se pudo leer esa imagen.', { type: 'error' });
    }
    savePlantillas();
    renderPlantillas();
}

function setPlantillaTemplate(template) {
    plantillas.template = PLANTILLA_TEMPLATES[template] ? template : 'general';
    savePlantillas();
    renderPlantillas();
}

function setPlantillaYear(year) {
    plantillas.year = parseInt(year, 10) || new Date().getFullYear();
    savePlantillas();
    renderPlantillas();
}

function downloadBlob(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

async function downloadPlantilla(i) {
    const row = plantillas.rows[i];
    if (!row) return;
    downloadBlob(await plantillaBlob(row), plantillaFileName(row));
}

// Todas: a una carpeta (Chrome/Edge) o, si no se puede, en un ZIP.
async function downloadAllPlantillas() {
    const rows = plantillasTopRows().map(({ r }) => r);
    if (!rows.length) return;
    const btn = document.getElementById('btn-plantillas-download');
    let dir = null;
    if (typeof window.showDirectoryPicker === 'function') {
        try {
            dir = await window.showDirectoryPicker({ id: 'otaku-hub-plantillas', mode: 'readwrite', startIn: 'desktop' });
        } catch (e) {
            if (e && e.name === 'AbortError') return;
            dir = null; // no se pudo: ZIP
        }
    }
    btn.disabled = true;
    const files = [];
    try {
        for (let i = 0; i < rows.length; i++) {
            btn.textContent = `Creando ${i + 1}/${rows.length}… ⏳`;
            const row = rows[i];
            const blob = await plantillaBlob(row);
            if (dir) {
                const handle = await dir.getFileHandle(plantillaFileName(row), { create: true });
                const w = await handle.createWritable();
                await w.write(blob);
                await w.close();
            } else {
                files.push({ name: plantillaFileName(row), data: new Uint8Array(await blob.arrayBuffer()) });
            }
        }
        if (dir) toast(`${rows.length} plantillas guardadas en "${dir.name}".`, { type: 'success' });
        else {
            // Nombre en ASCII: algunos navegadores ignoran nombres con «·» o acentos.
            const zipName = plantillasBaseName() + ' - plantillas.zip';
            downloadBlob(makeZip(files), zipName);
            toast(`${files.length} plantillas en un ZIP.`, { type: 'success' });
        }
    } catch (e) {
        toast(`No se pudieron crear las plantillas. ${e.message || ''}`.trim(), { type: 'error' });
    } finally {
        btn.disabled = false;
        btn.textContent = '⬇️ Descargar todas (PNG)';
    }
}

// --- ZIP sin compresión (los PNG ya van comprimidos) ---
let crcTable = null;
function crc32(data) {
    if (!crcTable) {
        crcTable = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
            crcTable[n] = c >>> 0;
        }
    }
    let crc = 0xffffffff;
    for (let i = 0; i < data.length; i++) crc = crcTable[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
}

function makeZip(files) {
    const enc = new TextEncoder();
    const parts = [],
        central = [];
    let offset = 0;
    const u16 = (v, a, o) => a.setUint16(o, v, true);
    const u32 = (v, a, o) => a.setUint32(o, v, true);
    files.forEach(f => {
        const name = enc.encode(f.name),
            crc = crc32(f.data),
            size = f.data.length;
        const local = new DataView(new ArrayBuffer(30));
        u32(0x04034b50, local, 0);
        u16(20, local, 4);
        u16(0x0800, local, 6); // nombres en UTF-8
        u16(0, local, 8);
        u32(crc, local, 14);
        u32(size, local, 18);
        u32(size, local, 22);
        u16(name.length, local, 26);
        parts.push(local, name, f.data);
        const c = new DataView(new ArrayBuffer(46));
        u32(0x02014b50, c, 0);
        u16(20, c, 4);
        u16(20, c, 6);
        u16(0x0800, c, 8);
        u32(crc, c, 16);
        u32(size, c, 20);
        u32(size, c, 24);
        u16(name.length, c, 28);
        u32(offset, c, 42);
        central.push(c, name);
        offset += 30 + name.length + size;
    });
    const centralSize = central.reduce((s, p) => s + p.byteLength, 0);
    const end = new DataView(new ArrayBuffer(22));
    u32(0x06054b50, end, 0);
    u16(files.length, end, 8);
    u16(files.length, end, 10);
    u32(centralSize, end, 12);
    u32(offset, end, 16);
    return new Blob([...parts, ...central, end], { type: 'application/zip' });
}
