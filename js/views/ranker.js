// =====================================================================
// RANKER DE OPENINGS Y ENDINGS
// ---------------------------------------------------------------------
// 0. Eliges qué valoras: openings (OP) o endings (ED).
// 1. Escribes animes (o añades los de un año de tu lista) o cargas de golpe
//    todos los OP/ED de una temporada (Anison Charts: estrenos y series en
//    emisión con tema nuevo; nunca películas, especiales ni insert songs).
// 2. Se buscan sus temas en AnimeThemes (vídeo y canción) y eliges
//    cuáles entran.
// 3. Les das 1-3 estrellas: son niveles (un ★★★ siempre queda por encima
//    de un ★★) y evitan duelos innecesarios.
// 4. Duelos: dentro de cada nivel, cada opening se coloca por inserción
//    binaria (≈ n·log₂n duelos, orden coherente). Antes se sumaban +50
//    puntos al ganador en una cola rotatoria, que no daba un orden fiable.
// El progreso se guarda en el dispositivo y se puede deshacer el último duelo.
// =====================================================================

const RANKER_KEY = 'ranker_data_v2';
const ANIMETHEMES_API = 'https://api.animethemes.moe';
const ANISON_DATA = 'https://anisonpreviews.com/data/season';
const TIERS = [3, 2, 1];
const SEASONS = [
    { key: 'winter', label: 'Invierno', animethemes: 'Winter' },
    { key: 'spring', label: 'Primavera', animethemes: 'Spring' },
    { key: 'summer', label: 'Verano', animethemes: 'Summer' },
    { key: 'fall', label: 'Otoño', animethemes: 'Fall' }
];

let state = loadRankerState();

function emptyRankerState() {
    return { step: 1, kind: 'OP', items: [], sorted: { 3: [], 2: [], 1: [] }, queue: [], current: null, history: [], result: null };
}

// --- Openings o endings ---
const rankerKind = () => (state.kind === 'ED' ? 'ED' : 'OP');
const themeWord = (plural = false) => (rankerKind() === 'ED' ? 'ending' : 'opening') + (plural ? 's' : '');

function setRankerKind(kind) {
    state.kind = kind === 'ED' ? 'ED' : 'OP';
    save();
    syncRankerKind();
}

function syncRankerKind() {
    document.querySelectorAll('#rankerView input[name="rankerKind"]').forEach(r => {
        r.checked = r.value === rankerKind();
    });
    const btn = document.getElementById('btn-start-ranker');
    if (btn && !btn.disabled) btn.textContent = `🔎 Buscar sus ${themeWord(true)}`;
}

function loadRankerState() {
    const saved = readStoredJSON(RANKER_KEY, null);
    if (saved && saved.items) return saved;
    // Migración del formato anterior (lista de nombres con estrellas y "elo").
    const old = readStoredJSON('ranker_data', null);
    if (old && Array.isArray(old.songs) && old.songs.length) {
        const fresh = emptyRankerState();
        fresh.items = old.songs.map(s => ({
            id: String(s.id),
            anime: s.name,
            label: s.name,
            img: s.img,
            stars: s.stars || 0,
            keep: s.action !== 'discard'
        }));
        const finished = old.pool && old.pool.length && old.duelsDone >= old.duelsTotal;
        if (finished) {
            fresh.result = old.pool
                .slice()
                .sort((a, b) => b.elo - a.elo)
                .map(s => String(s.id));
            fresh.step = 4;
        } else fresh.step = 3;
        return fresh;
    }
    return emptyRankerState();
}

function save() {
    try {
        localStorage.setItem(RANKER_KEY, JSON.stringify(state));
        localStorage.removeItem('ranker_data');
    } catch (e) {
        /* almacenamiento lleno o bloqueado */
    }
}

const delay = ms => new Promise(res => setTimeout(res, ms));
const itemById = id => state.items.find(i => i.id === id);

async function resetApp() {
    const ok = await confirmDialog({
        title: 'Reiniciar Opening Ranker',
        message: 'Se borrarán la lista, las estrellas y los duelos. No se puede deshacer.',
        confirmText: 'Reiniciar',
        danger: true
    });
    if (!ok) return;
    stopAllOpenings();
    const kind = rankerKind();
    state = emptyRankerState();
    state.kind = kind;
    save();
    document.getElementById('input').value = '';
    goToStep(1);
    toast('Opening Ranker reiniciado.', { type: 'success' });
}

function goToStep(n) {
    state.step = n;
    save();
    stopAllOpenings();
    document.querySelectorAll('#rankerView .screen').forEach(s => s.classList.remove('active'));
    document.getElementById('step-' + n).classList.add('active');
    if (n === 1) {
        fillRankerYears();
        fillRankerSeasons();
        syncRankerKind();
    }
    if (n === 2) renderDiscard();
    if (n === 3) renderRating();
    if (n === 4) renderDuel();
}

// --- Paso 1: lista de animes ---
function fillRankerYears() {
    const select = document.getElementById('rankerImportYear');
    if (!select) return;
    const years = [...new Set(_masterData.map(a => parseInt(a.year, 10)).filter(Boolean))].sort((a, b) => b - a);
    select.innerHTML = years.length
        ? years.map(y => `<option value="${y}">${y}</option>`).join('')
        : '<option value="">(cargando tu lista…)</option>';
}

function importRankerYear() {
    const year = parseInt(document.getElementById('rankerImportYear').value, 10);
    if (!year) return;
    const input = document.getElementById('input');
    const current = new Set(
        input.value
            .split('\n')
            .map(l => l.trim().toLowerCase())
            .filter(Boolean)
    );
    const add = _masterData
        .filter(a => parseInt(a.year, 10) === year)
        .map(a => String(a.anime).trim())
        .filter(t => !current.has(t.toLowerCase()));
    input.value = [input.value.trim(), ...add].filter(Boolean).join('\n');
    toast(add.length ? `Añadidos ${add.length} animes de ${year}.` : `Ya estaban todos los de ${year}.`, { type: 'info' });
}

// Temporada actual según el mes (Invierno = enero-marzo, …).
function currentSeason() {
    const now = new Date();
    return { key: SEASONS[Math.floor(now.getMonth() / 3)].key, year: now.getFullYear() };
}

function fillRankerSeasons() {
    const yearSelect = document.getElementById('rankerSeasonYear'),
        seasonSelect = document.getElementById('rankerSeason');
    if (!yearSelect || !seasonSelect || yearSelect.options.length) return;
    const cur = currentSeason();
    const years = [];
    for (let y = cur.year + 1; y >= 1990; y--) years.push(y);
    yearSelect.innerHTML = years.map(y => `<option value="${y}"${y === cur.year ? ' selected' : ''}>${y}</option>`).join('');
    seasonSelect.innerHTML = SEASONS.map(s => `<option value="${s.key}"${s.key === cur.key ? ' selected' : ''}>${s.label}</option>`).join(
        ''
    );
}

// ID de AniList y portada de cada nombre: de tu lista si está vinculada; si
// no, búsqueda en AniList (10 por consulta). Devuelve { nombre: { id, img } }.
async function resolveAnilistMedia(names, onProgress = () => {}) {
    const found = {};
    names.forEach(n => {
        const own = _masterData.find(a => String(a.anime).toLowerCase() === n.toLowerCase() && a.anilistId);
        if (own) found[n] = { id: own.anilistId, img: localStorage.getItem(`cover_id_${own.anilistId}`) };
    });
    const pending = names.filter(n => !found[n]);
    for (let i = 0; i < pending.length; i += 10) {
        onProgress(Math.min(i + 10, pending.length), pending.length);
        const batch = pending.slice(i, i + 10);
        const defs = batch.map((_, k) => `$s${k}: String`).join(', ');
        const body = batch
            .map((_, k) => `q${k}: Page(page: 1, perPage: 1) { media(search: $s${k}, type: ANIME) { id coverImage { large } } }`)
            .join(' ');
        const vars = {};
        batch.forEach((n, k) => {
            vars[`s${k}`] = n;
        });
        try {
            const json = await fetchAnilist(`query(${defs}) { ${body} }`, vars);
            batch.forEach((n, k) => {
                const m = json?.data?.[`q${k}`]?.media?.[0];
                if (m) found[n] = { id: m.id, img: m.coverImage?.large };
            });
        } catch (e) {
            /* sin resultados para este bloque */
        }
        await delay(700);
    }
    return found;
}

async function startApp() {
    const names = [
        ...new Set(
            document
                .getElementById('input')
                .value.split('\n')
                .map(l => l.trim())
                .filter(Boolean)
        )
    ];
    if (names.length === 0) return toast('Escribe al menos un anime (uno por línea).', { type: 'error' });
    const btn = document.getElementById('btn-start-ranker');
    const kind = rankerKind();
    btn.disabled = true;

    try {
        // 1) ID de AniList de cada anime.
        const found = await resolveAnilistMedia(names, (done, total) => {
            btn.textContent = `Buscando animes… ${done}/${total}`;
        });

        // 2) Temas de cada anime (AnimeThemes).
        const items = [];
        for (let i = 0; i < names.length; i++) {
            const name = names[i],
                media = found[name];
            btn.textContent = `Buscando ${themeWord(true)}… ${i + 1}/${names.length}`;
            const themes = media ? await fetchThemesForAnilistId(media.id, kind) : [];
            if (themes && themes.length) {
                themes.forEach(t =>
                    items.push({
                        id: `${media.id}-${t.slug}`,
                        anime: name,
                        anilistId: media.id,
                        img: media.img,
                        label: `${name} — ${t.slug}`,
                        slug: t.slug,
                        song: t.song,
                        artists: t.artists,
                        video: t.video,
                        download: t.download,
                        keep: true,
                        stars: 0
                    })
                );
            } else {
                items.push({
                    id: `name-${i}`,
                    anime: name,
                    anilistId: media ? media.id : null,
                    img: media ? media.img : null,
                    label: name,
                    keep: true,
                    stars: 0,
                    themes: themes === null ? 'error' : 'none'
                });
            }
            if (media) await delay(400);
        }
        state = emptyRankerState();
        state.kind = kind;
        state.items = items;
        goToStep(2);
    } finally {
        btn.disabled = false;
        btn.textContent = `🔎 Buscar sus ${themeWord(true)}`;
    }
}

// --- Temporada completa (Anison Charts) ---
// Cada fila es [anime, número(s) del tema, tipo, canción, artista]. Solo se
// usan las tablas "Anime" (estrenos) y "Ongoing" (series que siguen en
// emisión y estrenan tema esa temporada).
const normSong = s =>
    String(s || '')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '');

function parseAnisonSeason(json, kind) {
    const rows = [
        ...(Array.isArray(json?.newAnime) ? json.newAnime.map(r => ({ r, ongoing: false })) : []),
        ...(Array.isArray(json?.ongoingAnime) ? json.ongoingAnime.map(r => ({ r, ongoing: true })) : [])
    ];
    const seen = new Set();
    return rows
        .filter(({ r }) => Array.isArray(r) && r[0] && String(r[2]).toUpperCase() === kind)
        .map(({ r, ongoing }) => {
            const seqRaw = Array.isArray(r[1]) ? r[1][0] : r[1];
            const sequence = parseInt(seqRaw, 10) || null;
            return { anime: String(r[0]).trim(), sequence, song: String(r[3] || '').trim(), artists: String(r[4] || '').trim(), ongoing };
        })
        .filter(e => {
            const key = `${e.anime.toLowerCase()}|${e.sequence}|${normSong(e.song)}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
}

// El tema de AnimeThemes que corresponde a una canción (por título).
function matchTheme(themes, song) {
    const n = normSong(song);
    if (!n || !themes) return null;
    return (
        themes.find(t => normSong(t.song) === n) ||
        themes.find(t => {
            const m = normSong(t.song);
            return m.length >= 4 && n.length >= 4 && (m.includes(n) || n.includes(m));
        }) ||
        null
    );
}

// Todos los temas de los estrenos de una temporada en AnimeThemes, por ID de
// AniList: { anilistId: [temas] }. null si AnimeThemes no responde.
async function fetchSeasonThemes(year, season, kind) {
    const map = {};
    let url = `${ANIMETHEMES_API}/anime?filter[year]=${year}&filter[season]=${season}&include=resources,animethemes.animethemeentries.videos,animethemes.song.artists&page[size]=100`;
    for (let page = 0; url && page < 5; page++) {
        let json;
        try {
            const res = await fetch(url, { headers: { Accept: 'application/json' } });
            if (!res.ok) return page ? map : null;
            json = await res.json();
        } catch (e) {
            return page ? map : null;
        }
        const list = Array.isArray(json.anime) ? json.anime : [];
        // Si el filtro no se aplicara, no recorremos todo el catálogo.
        if (list.some(a => a.year && Number(a.year) !== Number(year))) return page ? map : null;
        list.forEach(a => {
            const res = (a.resources || []).find(r => /^anilist$/i.test(String(r.site)) && r.external_id);
            if (res) map[res.external_id] = parseAnimeThemes(a, kind);
        });
        url = json.links && json.links.next;
        if (url) await delay(700);
    }
    return map;
}

async function importAnisonSeason() {
    const seasonKey = document.getElementById('rankerSeason').value,
        year = parseInt(document.getElementById('rankerSeasonYear').value, 10);
    const season = SEASONS.find(s => s.key === seasonKey);
    if (!season || !year) return;
    const kind = rankerKind();
    const btn = document.getElementById('btn-ranker-season'),
        origText = btn.textContent;
    const seasonName = `${season.label} ${year}`;
    btn.disabled = true;
    try {
        btn.textContent = 'Cargando temporada…';
        let json;
        try {
            const res = await fetch(`${ANISON_DATA}/${season.key}-${year}.json`);
            if (res.status === 404) return toast(`Anison Charts no tiene datos de ${seasonName}.`, { type: 'error' });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            json = await res.json();
        } catch (e) {
            return toast(`No se pudo cargar ${seasonName} desde Anison Charts. Revisa tu conexión.`, { type: 'error' });
        }
        const entries = parseAnisonSeason(json, kind);
        if (!entries.length) return toast(`${seasonName} no tiene ${themeWord(true)} en Anison Charts.`, { type: 'info' });

        // 1) ID de AniList y portada de cada anime.
        const names = [...new Set(entries.map(e => e.anime))];
        const found = await resolveAnilistMedia(names, (done, total) => {
            btn.textContent = `Buscando animes… ${done}/${total}`;
        });

        // 2) Vídeos de AnimeThemes: los estrenos de golpe; las series en emisión, una a una.
        btn.textContent = `Buscando vídeos…`;
        const themesById = (await fetchSeasonThemes(year, season.animethemes, kind)) || null;
        if (themesById) {
            const ongoingIds = [...new Set(entries.filter(e => e.ongoing && found[e.anime]).map(e => found[e.anime].id))].filter(
                id => !themesById[id]
            );
            for (let i = 0; i < ongoingIds.length; i++) {
                btn.textContent = `Buscando vídeos… ${i + 1}/${ongoingIds.length}`;
                const themes = await fetchThemesForAnilistId(ongoingIds[i], kind);
                if (themes === null) break; // AnimeThemes dejó de responder
                themesById[ongoingIds[i]] = themes;
                await delay(400);
            }
        }

        const seen = new Set();
        const items = [];
        entries.forEach(e => {
            const media = found[e.anime];
            const slug = `${kind}${e.sequence || ''}`;
            const id = `season-${media ? media.id : normSong(e.anime)}-${slug}-${normSong(e.song)}`;
            if (seen.has(id)) return;
            seen.add(id);
            const theme = media && themesById ? matchTheme(themesById[media.id], e.song) : null;
            items.push({
                id,
                anime: e.anime,
                anilistId: media ? media.id : null,
                img: media ? media.img : null,
                label: `${e.anime} — ${slug}`,
                slug,
                song: e.song,
                artists: e.artists,
                video: theme ? theme.video : null,
                download: theme ? theme.download : null,
                ongoing: e.ongoing,
                keep: true,
                stars: 0
            });
        });
        state = emptyRankerState();
        state.kind = kind;
        state.source = seasonName;
        state.items = items;
        goToStep(2);
        const withVideo = items.filter(i => i.video).length;
        toast(
            `${items.length} ${themeWord(true)} de ${seasonName}` +
                (themesById ? ` (${withVideo} con vídeo de AnimeThemes).` : '. AnimeThemes no respondió: se escuchan en YouTube.'),
            { type: 'success' }
        );
    } finally {
        btn.disabled = false;
        btn.textContent = origText;
    }
}

// Openings (OP) o endings (ED) de un anime por su ID de AniList. Devuelve []
// si no tiene y null si AnimeThemes no responde. Se prueban las dos grafías
// del sitio porque la documentación no es clara sobre ellas.
async function fetchThemesForAnilistId(anilistId, kind = 'OP') {
    for (const site of ['AniList', 'Anilist']) {
        const url = `${ANIMETHEMES_API}/anime?filter[has]=resources&filter[site]=${site}&filter[external_id]=${anilistId}&include=animethemes.animethemeentries.videos,animethemes.song.artists`;
        let res;
        try {
            res = await fetch(url, { headers: { Accept: 'application/json' } });
        } catch (e) {
            return null;
        }
        if (res.status === 429) {
            await delay(5000);
            continue;
        }
        if (res.status >= 500) return null; // AnimeThemes caído: "no respondió", no "sin openings"
        if (!res.ok) continue;
        let json;
        try {
            json = await res.json();
        } catch (e) {
            continue;
        }
        const anime = Array.isArray(json.anime) ? json.anime[0] : null;
        if (anime) return parseAnimeThemes(anime, kind);
    }
    return [];
}

function parseAnimeThemes(anime, kind = 'OP') {
    return (anime.animethemes || [])
        .filter(t => String(t.type).toUpperCase() === kind)
        .sort((a, b) => (a.sequence || 1) - (b.sequence || 1))
        .map(t => {
            const entry = (t.animethemeentries || []).find(e => (e.videos || []).length) || {};
            // El vídeo más ligero que siga viéndose bien (480p o más) para no gastar datos.
            const videos = (entry.videos || []).filter(v => v.link).sort((a, b) => (a.resolution || 9999) - (b.resolution || 9999));
            const video = videos.find(v => (v.resolution || 0) >= 480) || videos[videos.length - 1] || null;
            // Para descargar (y montar el vídeo del top): sin créditos y con la mejor calidad.
            const all = (t.animethemeentries || []).flatMap(e => e.videos || []).filter(v => v.link);
            const score = v => (v.nc ? 10000 : 0) + (String(v.overlap || 'None') === 'None' ? 5000 : 0) + (v.resolution || 0);
            const best = all.sort((a, b) => score(b) - score(a))[0] || video;
            return {
                slug: t.slug || `${kind}${t.sequence || ''}`,
                song: t.song?.title || '',
                artists: (t.song?.artists || [])
                    .map(a => a.name)
                    .filter(Boolean)
                    .join(', '),
                video: video ? video.link : null,
                download: best ? best.link : null
            };
        });
}

// --- Reproductor (uno a la vez) ---
function openingPlayerHTML(item) {
    if (item.video) {
        return `<button type="button" class="chip-btn accent-magenta chip-btn--sm" onclick="toggleOpening(this, ${jsArg(item.video)})">▶ Escuchar</button>`;
    }
    const extra = item.song ? `${item.song} ${item.artists || ''}` : item.slug || themeWord();
    const q = encodeURIComponent(`${item.anime} ${extra}`.trim());
    return `<a class="chip-btn accent-magenta chip-btn--sm" href="https://www.youtube.com/results?search_query=${q}" target="_blank" rel="noopener">▶ YouTube</a>`;
}

function stopAllOpenings() {
    document.querySelectorAll('#rankerView video.opening-video').forEach(v => {
        v.pause();
        v.remove();
    });
    document.querySelectorAll('#rankerView [data-playing]').forEach(b => {
        b.textContent = '▶ Escuchar';
        delete b.dataset.playing;
    });
}

function toggleOpening(button, src) {
    const playing = button.dataset.playing;
    stopAllOpenings();
    if (playing) return;
    const video = document.createElement('video');
    video.className = 'opening-video';
    video.src = src;
    video.controls = true;
    video.autoplay = true;
    video.playsInline = true;
    video.preload = 'none';
    video.onerror = () => {
        toast(`No se pudo reproducir este ${themeWord()}.`, { type: 'error' });
        stopAllOpenings();
    };
    button.dataset.playing = '1';
    button.textContent = '⏸ Parar';
    button.closest('.ranker-card').appendChild(video);
}

function itemMetaHTML(item) {
    const song = item.song ? `<span class="ranker-song">🎵 ${esc(item.song)}${item.artists ? ` · ${esc(item.artists)}` : ''}</span>` : '';
    const ongoing = item.ongoing ? '<span class="ranker-tag">En emisión</span>' : '';
    const note =
        item.themes === 'none'
            ? `<span class="ranker-song">Sin ${themeWord(true)} en AnimeThemes</span>`
            : item.themes === 'error'
              ? '<span class="ranker-song">AnimeThemes no respondió</span>'
              : '';
    return `<span class="ranker-title">${esc(item.label)}${ongoing}</span>${song}${note}`;
}

function coverHTML(item, size = '') {
    return `<span class="img-container ${size}"><img src="${esc(item.img || FALLBACK_IMG)}" class="img-thumb" alt="" loading="lazy" onerror="this.onerror=null; this.src='${FALLBACK_IMG}';"></span>`;
}

// --- Paso 2: elegir temas ---
function renderDiscard() {
    const kept = state.items.filter(i => i.keep).length;
    document.getElementById('ranker-discard-count').textContent =
        `${state.source ? state.source + ': ' : ''}${kept} de ${state.items.length} ${themeWord(true)} seleccionados`;
    document.getElementById('discard-list').innerHTML = state.items
        .map(
            s => `
        <div class="list-item ranker-card ${s.keep ? 'item-keep' : 'item-discard'}">
            ${coverHTML(s)}
            <div class="ranker-info">${itemMetaHTML(s)}</div>
            <div class="ranker-actions">
                ${openingPlayerHTML(s)}
                <button type="button" class="btn-icon ${s.keep ? 'btn-keep' : 'btn-discard'}" onclick="markItem(${jsArg(s.id)})" aria-pressed="${s.keep}" aria-label="${s.keep ? 'Quitar' : 'Incluir'} ${esc(s.label)}">${s.keep ? '✔' : '✕'}</button>
            </div>
        </div>`
        )
        .join('');
}

function markItem(id) {
    const item = itemById(String(id));
    if (item) item.keep = !item.keep;
    save();
    renderDiscard();
}

function prepareRating() {
    if (!state.items.some(s => s.keep)) return toast(`Mantén (✔) al menos un ${themeWord()} para continuar.`, { type: 'error' });
    goToStep(3);
}

// --- Paso 3: estrellas (niveles) ---
function renderRating() {
    const kept = state.items.filter(s => s.keep);
    document.getElementById('rating-list').innerHTML = kept
        .map(
            s => `
        <div class="list-item ranker-card">
            ${coverHTML(s)}
            <div class="ranker-info">${itemMetaHTML(s)}</div>
            <div class="ranker-actions">
                ${openingPlayerHTML(s)}
                <div class="ranker-stars" role="radiogroup" aria-label="Estrellas para ${esc(s.label)}">
                    ${[1, 2, 3].map(i => `<button type="button" class="star ${i <= s.stars ? 'active' : ''}" role="radio" aria-checked="${s.stars === i}" aria-label="${i} estrella${i > 1 ? 's' : ''}" onclick="setStars(${jsArg(s.id)}, ${i})">★</button>`).join('')}
                </div>
            </div>
        </div>`
        )
        .join('');
}

function setStars(id, val) {
    const item = itemById(String(id));
    if (item) item.stars = item.stars === val ? 0 : val;
    save();
    renderRating();
}

// Nº máximo de duelos para ordenar n elementos por inserción binaria.
function maxDuels(n) {
    let total = 0;
    for (let k = 1; k < n; k++) total += Math.ceil(Math.log2(k + 1));
    return total;
}

function startDuels() {
    const rated = state.items.filter(s => s.keep && s.stars > 0);
    if (rated.length < 2) return toast(`Da estrellas al menos a 2 ${themeWord(true)} para empezar los duelos.`, { type: 'error' });
    const unrated = state.items.filter(s => s.keep && !s.stars).length;
    if (unrated) toast(`${unrated} sin estrellas no entran en los duelos.`, { type: 'info' });
    state.sorted = { 3: [], 2: [], 1: [] };
    state.queue = TIERS.flatMap(t => rated.filter(s => s.stars === t).map(s => s.id));
    state.current = null;
    state.history = [];
    state.result = null;
    state.exported = null;
    state.totalDuels = TIERS.reduce((sum, t) => sum + maxDuels(rated.filter(s => s.stars === t).length), 0);
    state.duelsDone = 0;
    advanceInsertion();
    goToStep(4);
}

// Prepara el siguiente duelo (o termina).
function advanceInsertion() {
    while (!state.current && state.queue.length) {
        const id = state.queue.shift();
        const tier = itemById(id).stars;
        const list = state.sorted[tier];
        if (list.length === 0) {
            list.push(id);
            continue;
        } // el primero de su nivel no necesita duelo
        state.current = { id, tier, lo: 0, hi: list.length };
    }
    if (!state.current && !state.queue.length) {
        state.result = TIERS.flatMap(t => state.sorted[t]);
    }
}

function vote(candidateWins) {
    const c = state.current;
    if (!c) return;
    state.history.push(JSON.stringify({ sorted: state.sorted, queue: state.queue, current: state.current, duelsDone: state.duelsDone }));
    if (state.history.length > 60) state.history.shift();
    const mid = Math.floor((c.lo + c.hi) / 2);
    if (candidateWins) c.hi = mid;
    else c.lo = mid + 1;
    state.duelsDone++;
    if (c.lo >= c.hi) {
        state.sorted[c.tier].splice(c.lo, 0, c.id);
        state.current = null;
        advanceInsertion();
    }
    save();
    renderDuel();
}

function undoDuel() {
    const last = state.history.pop();
    if (!last) return;
    Object.assign(state, JSON.parse(last), { result: null, exported: null });
    save();
    renderDuel();
}

function renderDuel() {
    stopAllOpenings();
    const box = document.getElementById('duel-box'),
        fill = document.getElementById('progress-fill');
    if (state.result) {
        fill.style.width = '100%';
        box.innerHTML = `
            <h3>🏆 Tu ranking de ${themeWord(true)}${state.source ? ` · ${esc(state.source)}` : ''}</h3>
            <div class="ranker-final">${state.result
                .map((id, i) => {
                    const s = itemById(id);
                    return s
                        ? `
                <div class="list-item ranker-card">
                    <strong class="ranker-pos">#${i + 1}</strong>${coverHTML(s)}
                    <div class="ranker-info">${itemMetaHTML(s)}</div>
                    <div class="ranker-actions">${openingPlayerHTML(s)}</div>
                </div>`
                        : '';
                })
                .join('')}</div>
            <div class="ranker-final-actions">
                <button type="button" class="chip-btn accent-green" id="btn-ranker-export" onclick="exportRankerToSheets()">📤 Exportar a Google Sheets</button>
                ${
                    rankerVideoList().length
                        ? '<button type="button" class="chip-btn accent-magenta" id="btn-ranker-download" onclick="downloadRankerVideos()">⬇️ Descargar vídeos</button>'
                        : ''
                }
                <button type="button" class="chip-btn accent-cyan" onclick="copyRankerResult()">📋 Copiar como texto</button>
                ${state.history.length ? '<button type="button" class="chip-btn accent-yellow" onclick="undoDuel()">↶ Deshacer último duelo</button>' : ''}
            </div>
            ${videoFallbackHTML()}
            ${
                state.exported && state.exported.url
                    ? `<p class="ranker-help ranker-exported">✔️ Exportado a tu Drive: <a href="${esc(state.exported.url)}" target="_blank" rel="noopener">${esc(state.exported.name)}</a></p>`
                    : ''
            }`;
        return;
    }
    const c = state.current;
    if (!c) {
        box.innerHTML = '';
        return;
    }
    const list = state.sorted[c.tier];
    const a = itemById(c.id),
        b = itemById(list[Math.floor((c.lo + c.hi) / 2)]);
    const pct = state.totalDuels ? Math.min(99, Math.round((state.duelsDone / state.totalDuels) * 100)) : 0;
    fill.style.width = pct + '%';
    const card = (s, wins, key) => `
        <div class="ranker-card ranker-duel-card">
            <button type="button" class="ranker-pick" onclick="vote(${wins})" aria-label="Elegir ${esc(s.label)} (tecla ${key})">
                ${coverHTML(s, 'ranker-duel-cover')}
                <span class="ranker-info">${itemMetaHTML(s)}</span>
                <span class="ranker-key" aria-hidden="true">${key}</span>
            </button>
            ${openingPlayerHTML(s)}
        </div>`;
    box.innerHTML = `
        <h3 class="ranker-question">¿Qué ${themeWord()} es mejor?</h3>
        <p class="ranker-progress-text">Duelo ${state.duelsDone + 1} · como máximo quedan ${Math.max(1, state.totalDuels - state.duelsDone)} · nivel ${'★'.repeat(c.tier)}</p>
        <div class="ranker-duel">${card(a, true, '1')}<div class="ranker-vs">VS</div>${card(b, false, '2')}</div>
        ${state.history.length ? '<button type="button" class="chip-btn accent-yellow ranker-undo" onclick="undoDuel()">↶ Deshacer último duelo</button>' : ''}`;
}

// Exporta el ranking terminado a una hoja de cálculo nueva en tu Drive
// (Apps Script v6): A "#", B "Anime", C "Song" ("Canción" by Artista).
async function exportRankerToSheets() {
    if (!state.result || !state.result.length) return;
    const rows = state.result
        .map(id => itemById(id))
        .filter(Boolean)
        .map(s => ({ anime: s.anime, song: s.song || '', artists: s.artists || '' }));
    const title = ['OTAKU HUB', `Ranking de ${themeWord(true)}`, state.source, new Date().toISOString().slice(0, 10)]
        .filter(Boolean)
        .join(' · ');
    const btn = document.getElementById('btn-ranker-export');
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Exportando… ⏳';
    }
    try {
        const result = await sheetsWrite({ action: 'export_ranker', title, rows }, { minVersion: 6, queueable: false });
        if (result.confirmed && result.data && result.data.url) {
            state.exported = { url: result.data.url, name: result.data.name || title };
            save();
            toast(`Ranking exportado a tu Drive: "${state.exported.name}".`, { type: 'success' });
        } else {
            toast(`Enviado. Busca "${title}" en tu Drive.`, { type: 'info' });
        }
    } catch (err) {
        const msg =
            err.code === 'OUTDATED'
                ? 'Para exportar, actualiza tu Apps Script a la versión 6 (docs/APPS-SCRIPT.md).'
                : err.code === 'OFFLINE'
                  ? 'Sin conexión: no se ha podido exportar.'
                  : `No se pudo exportar. ${err.message || ''}`.trim();
        toast(msg, { type: 'error' });
    } finally {
        renderDuel();
    }
}

// --- Descargar los vídeos del ranking ---
// 1) Chrome/Edge de escritorio: eliges una carpeta y se guardan ahí, con el
//    número de su posición en el nombre.
// 2) Si el navegador no deja elegir carpeta o AnimeThemes no permite
//    descargarlos desde la app: scripts (Windows / Mac-Linux) y lista de
//    enlaces para descargarlos tú.
// Solo se descargan vídeos de AnimeThemes; lo que solo tiene YouTube, no.
let rankerVideoFallback = null; // resultado (ids) para el que se ofrece el plan B

const safeFileName = name =>
    String(name || '')
        .replace(/[<>:"/\\|?*]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^[.\s]+|[.\s]+$/g, '')
        .slice(0, 150) || 'video';

function rankerFolderName() {
    return safeFileName(['Ranking de ' + themeWord(true), state.source].filter(Boolean).join(' - '));
}

// [{ pos, item, url, file }] en el orden del ranking (solo con vídeo).
function rankerVideoList() {
    if (!state.result) return [];
    const width = Math.max(2, String(state.result.length).length);
    return state.result
        .map((id, i) => ({ pos: i + 1, item: itemById(id) }))
        .filter(v => v.item && v.item.video)
        .map(v => {
            const url = v.item.download || v.item.video;
            const m = String(url).match(/\.(webm|mp4)(?:$|\?)/i);
            const ext = m ? m[1].toLowerCase() : 'webm';
            const parts = [String(v.pos).padStart(width, '0'), v.item.anime, v.item.slug, v.item.song].filter(Boolean);
            return { ...v, url, file: `${safeFileName(parts.join(' - '))}.${ext}` };
        });
}

async function downloadRankerVideos() {
    const list = rankerVideoList();
    if (!list.length) return;
    const withoutVideo = state.result.length - list.length;
    if (typeof window.showDirectoryPicker !== 'function') {
        return offerVideoFallback('Tu navegador no deja elegir una carpeta (hace falta Chrome o Edge de escritorio).');
    }
    let dir;
    try {
        dir = await window.showDirectoryPicker({ id: 'otaku-hub-videos', mode: 'readwrite', startIn: 'desktop' });
    } catch (e) {
        if (e && e.name === 'AbortError') return; // canceló el selector
        return offerVideoFallback('No se pudo abrir la carpeta elegida.');
    }
    const btn = document.getElementById('btn-ranker-download');
    if (btn) btn.disabled = true;
    let done = 0;
    const failed = [];
    try {
        for (let i = 0; i < list.length; i++) {
            const v = list[i];
            if (btn) btn.textContent = `Descargando ${i + 1}/${list.length}… ⏳`;
            let res;
            try {
                res = await fetch(v.url);
            } catch (e) {
                // El primero ni siquiera se puede pedir: AnimeThemes no deja descargar desde la app.
                if (done === 0 && failed.length === 0) {
                    return offerVideoFallback('AnimeThemes no permite descargar los vídeos desde la app.');
                }
                failed.push(v);
                continue;
            }
            if (!res.ok || !res.body) {
                failed.push(v);
                continue;
            }
            try {
                const handle = await dir.getFileHandle(v.file, { create: true });
                const writable = await handle.createWritable();
                await res.body.pipeTo(writable);
                done++;
            } catch (e) {
                failed.push(v);
            }
        }
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = '⬇️ Descargar vídeos';
        }
    }
    const extra = withoutVideo ? ` ${withoutVideo} sin vídeo (solo YouTube) no se descargan.` : '';
    if (failed.length) {
        toast(`${done} de ${list.length} vídeos guardados. Fallaron: ${failed.map(v => '#' + v.pos).join(', ')}.${extra}`, {
            type: 'error',
            duration: 10000
        });
    } else {
        toast(`${done} vídeos guardados en la carpeta "${dir.name}".${extra}`, { type: 'success', duration: 8000 });
    }
}

function offerVideoFallback(reason) {
    rankerVideoFallback = { key: state.result.join('|'), reason };
    renderDuel();
    const box = document.getElementById('ranker-video-fallback');
    if (box) box.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function videoFallbackHTML() {
    if (!rankerVideoFallback || !state.result || rankerVideoFallback.key !== state.result.join('|')) return '';
    const n = rankerVideoList().length;
    return `
        <div class="ranker-fallback" id="ranker-video-fallback" role="region" aria-label="Descargar los vídeos con un script">
            <p><strong>${esc(rankerVideoFallback.reason)}</strong> Descárgalos con uno de estos archivos (${n} vídeos, en una carpeta "${esc(rankerFolderName())}" junto al archivo):</p>
            <div class="ranker-final-actions">
                <button type="button" class="chip-btn accent-cyan" onclick="downloadVideoScript('ps1')">🪟 Script para Windows</button>
                <button type="button" class="chip-btn accent-cyan" onclick="downloadVideoScript('sh')">🍎 Script para Mac / Linux</button>
                <button type="button" class="chip-btn accent-cyan" onclick="downloadVideoScript('txt')">📄 Lista de enlaces</button>
            </div>
            <ul class="ranker-fallback-help">
                <li><strong>Windows:</strong> guarda el archivo en tu escritorio, clic derecho → <em>Ejecutar con PowerShell</em>.</li>
                <li><strong>Mac / Linux:</strong> guárdalo en tu escritorio y en Terminal: <code>sh ~/Desktop/descargar-videos.sh</code></li>
                <li><strong>Lista:</strong> un enlace por línea, para un gestor de descargas.</li>
            </ul>
        </div>`;
}

// Contenido de los archivos del plan B (también lo usan las pruebas).
function buildVideoScript(kind) {
    const list = rankerVideoList(),
        folder = rankerFolderName();
    if (kind === 'txt') return list.map(v => v.url).join('\n') + '\n';
    if (kind === 'ps1') {
        const q = t => `'${String(t).replace(/'/g, "''")}'`;
        return [
            '# OTAKU HUB: descarga los vídeos de tu ranking en una carpeta junto a este archivo.',
            '$ErrorActionPreference = "Continue"',
            '$ProgressPreference = "SilentlyContinue"',
            `$dir = Join-Path $PSScriptRoot ${q(folder)}`,
            'New-Item -ItemType Directory -Force -Path $dir | Out-Null',
            ...list.map(
                (v, i) =>
                    `Write-Host "${i + 1}/${list.length}"; try { Invoke-WebRequest -Uri ${q(v.url)} -OutFile (Join-Path $dir ${q(v.file)}) } catch { Write-Host "Fallo: ${v.pos}" }`
            ),
            'Write-Host "Listo: $dir"',
            'Read-Host "Pulsa Intro para cerrar"'
        ].join('\r\n');
    }
    const q = t => `'${String(t).replace(/'/g, "'\\''")}'`;
    return (
        [
            '#!/bin/sh',
            '# OTAKU HUB: descarga los vídeos de tu ranking en una carpeta junto a este archivo.',
            'cd "$(dirname "$0")" || exit 1',
            `mkdir -p ${q(folder)}`,
            ...list.map(
                (v, i) =>
                    `echo '${i + 1}/${list.length}'; curl -L --fail -o ${q(folder + '/' + v.file)} ${q(v.url)} || echo 'Fallo: ${v.pos}'`
            ),
            `echo ${q('Listo: ' + folder)}`
        ].join('\n') + '\n'
    );
}

function downloadVideoScript(kind) {
    const names = { ps1: 'descargar-videos.ps1', sh: 'descargar-videos.sh', txt: 'enlaces-videos.txt' };
    // PowerShell 5 lee bien tildes y japonés solo si el archivo lleva BOM UTF-8.
    const content = (kind === 'ps1' ? '\ufeff' : '') + buildVideoScript(kind);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
    a.download = names[kind];
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function copyRankerResult() {
    const text = state.result
        .map((id, i) => {
            const s = itemById(id);
            return `${i + 1}. ${s.label}${s.song ? ` — ${s.song}${s.artists ? ' (' + s.artists + ')' : ''}` : ''}`;
        })
        .join('\n');
    navigator.clipboard.writeText(text).then(
        () => toast('Ranking copiado.', { type: 'success' }),
        () => toast('No se pudo copiar (permiso del navegador).', { type: 'error' })
    );
}

// Teclas 1 / 2 para votar en los duelos.
document.addEventListener('keydown', e => {
    if (!document.getElementById('rankerView').classList.contains('active') || !state.current) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName)) return;
    if (e.key === '1') vote(true);
    else if (e.key === '2') vote(false);
});

// Al abrir la app: volver al paso en el que se quedó.
document.addEventListener('DOMContentLoaded', () => goToStep(state.step || 1));
