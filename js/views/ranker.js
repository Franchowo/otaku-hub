// =====================================================================
// RANKER DE OPENINGS Y ENDINGS
// ---------------------------------------------------------------------
// 0. Eliges qué valoras: openings (OP) o endings (ED).
// 1. Escribes animes (o añades los de un año de tu lista) o cargas de golpe
//    todos los OP/ED de una temporada (Anison Charts: estrenos y series en
//    emisión con tema nuevo; nunca películas, especiales ni insert songs).
// 2. Valoras cada tema en una sola pasada (lista o «uno a uno» con teclado):
//    ✕ fuera, o 1-3 estrellas. Las estrellas son niveles (un ★★★ siempre
//    queda por encima de un ★★) y evitan duelos innecesarios.
// 3. Duelos con CORTE (por defecto top 20 en openings y top 15 en endings,
//    ajustable): los niveles se recorren de arriba abajo y, en cuanto se
//    llena el top, los de debajo no se comparan. En el nivel donde cae el
//    corte solo se buscan los mejores: cada tema se mide primero contra el
//    último puesto y, si pierde, queda fuera con un solo duelo. Dentro del
//    top se ordena por inserción binaria (≈ n·log₂n duelos). Al terminar se
//    puede ampliar el corte y seguir con los duelos que falten.
// El progreso se guarda en el dispositivo y se puede deshacer el último duelo.
// =====================================================================

const RANKER_KEY = 'ranker_data_v2';
const ANIMETHEMES_API = 'https://api.animethemes.moe';
const ANISON_DATA = 'https://anisonpreviews.com/data/season';
const TIERS = [3, 2, 1];
const RANKER_VERSION = 3;
const DEFAULT_CUT = { OP: 20, ED: 15 };
const SEASONS = [
    { key: 'winter', label: 'Invierno', animethemes: 'Winter' },
    { key: 'spring', label: 'Primavera', animethemes: 'Spring' },
    { key: 'summer', label: 'Verano', animethemes: 'Summer' },
    { key: 'fall', label: 'Otoño', animethemes: 'Fall' }
];

let state = loadRankerState();

function emptyRankerState() {
    return {
        v: RANKER_VERSION,
        step: 1,
        kind: 'OP',
        cut: null, // null = el de por defecto (20 OP / 15 ED); 0 = sin corte
        items: [],
        sorted: emptyTiers(),
        dropped: emptyTiers(), // procesados que no entran en el top (peores que todo lo de sorted)
        queue: [],
        current: null,
        history: [],
        result: null,
        rateMode: 'list',
        focusIndex: 0
    };
}

function emptyTiers() {
    return { 3: [], 2: [], 1: [] };
}

// Corte del top: nº de puestos que se ordenan (0 = todos).
function rankerCut() {
    const c = state.cut;
    if (c === null || c === undefined || c === '') return DEFAULT_CUT[rankerKind()];
    return Math.max(0, parseInt(c, 10) || 0);
}

// --- Openings o endings ---
const rankerKind = () => (state.kind === 'ED' ? 'ED' : 'OP');
const themeWord = (plural = false) => (rankerKind() === 'ED' ? 'ending' : 'opening') + (plural ? 's' : '');

function setRankerKind(kind) {
    state.kind = kind === 'ED' ? 'ED' : 'OP';
    state.cut = null; // vuelve al corte por defecto de ese tipo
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
    if (saved && saved.items) return migrateRankerState(saved);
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
        } else fresh.step = 2;
        return fresh;
    }
    return emptyRankerState();
}

// Formato v2 (pasos 1-4, sin corte) → v3 (pasos 1-3, con corte).
function migrateRankerState(saved) {
    if (saved.v >= RANKER_VERSION) return saved;
    const s = { ...emptyRankerState(), ...saved, v: RANKER_VERSION };
    s.step = saved.step >= 4 ? 3 : saved.step === 3 ? 2 : saved.step || 1;
    s.sorted = saved.sorted || emptyTiers();
    s.dropped = emptyTiers();
    s.queue = (saved.queue || []).map(id => {
        const it = (saved.items || []).find(i => i.id === id);
        return { id, tier: it ? it.stars : 1, floor: 0 };
    });
    s.history = [];
    // Unos duelos ya empezados siguen sin corte, como se empezaron.
    if (saved.current || (saved.queue && saved.queue.length) || saved.result) s.cut = 0;
    return s;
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
    if (n === 2) renderRating();
    if (n === 3) renderDuel();
    if (n >= 2) fillMissingCovers();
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

// ID de AniList y portada de cada nombre. Por orden:
// 1) tu lista, si el anime está vinculado;
// 2) con { season, year }: el listado de esa temporada en AniList, cruzando
//    títulos romaji, inglés, japonés y sinónimos (los nombres de Anison
//    Charts no siempre los encuentra la búsqueda de AniList);
// 3) búsqueda por nombre (10 por consulta) y, si no sale, con variantes:
//    sin «(Rebroadcast)» y similares, sin «#» delante y sin el subtítulo.
// Devuelve { nombre: { id, img } }.
async function resolveAnilistMedia(names, onProgress = () => {}, { season = null, year = null } = {}) {
    const found = {};
    names.forEach(n => {
        const own = _masterData.find(a => String(a.anime).toLowerCase() === n.toLowerCase() && a.anilistId);
        if (own) {
            // La caché de portadas guarda un «?» (data:) si no encontró nada: eso no vale.
            const cached = localStorage.getItem(`cover_id_${own.anilistId}`);
            found[n] = { id: own.anilistId, img: isRealCover(cached) ? cached : null };
        }
    });
    if (season && year) {
        let pending = names.filter(n => !found[n]);
        if (pending.length) Object.assign(found, matchSeasonMedia(pending, await fetchSeasonMedia(season, year)));
        // Las series en emisión (y alguna mal fechada) están en la temporada anterior.
        pending = names.filter(n => !found[n]);
        if (pending.length) {
            const prev = previousSeason(season, year);
            Object.assign(found, matchSeasonMedia(pending, await fetchSeasonMedia(prev.season, prev.year)));
        }
    }
    const arabic = n => (romanToArabic(n) !== n ? romanToArabic(n) : null);
    for (const variant of [n => n, titleVariant, arabic]) {
        const pending = names
            .filter(n => !found[n])
            .map(n => [n, variant(n)])
            .filter(([, q]) => q);
        for (let i = 0; i < pending.length; i += 10) {
            onProgress(Math.min(i + 10, pending.length), pending.length);
            const batch = pending.slice(i, i + 10);
            const defs = batch.map((_, k) => `$s${k}: String`).join(', ');
            const body = batch
                .map((_, k) => `q${k}: Page(page: 1, perPage: 1) { media(search: $s${k}, type: ANIME) { id coverImage { large } } }`)
                .join(' ');
            const vars = {};
            batch.forEach(([, q], k) => {
                vars[`s${k}`] = q;
            });
            const json = await fetchAnilistRetrying(`query(${defs}) { ${body} }`, vars);
            batch.forEach(([n], k) => {
                const m = json?.data?.[`q${k}`]?.media?.[0];
                if (m) found[n] = { id: m.id, img: m.coverImage?.large };
            });
        }
    }
    return found;
}

// Temporada del ranking (también para los guardados antes: «Otoño 2025»).
function rankerSeasonInfo() {
    if (state.season && state.season.season) return state.season;
    const m = String(state.source || '').match(/^(\S+)\s+(\d{4})$/);
    const s = m && SEASONS.find(x => x.label.toLowerCase() === m[1].toLowerCase());
    return s ? { season: s.key, year: Number(m[2]) } : null;
}

// Título sin adornos para una segunda búsqueda (null si no cambia nada).
function titleVariant(name) {
    const v = String(name)
        .replace(/\s*[([].*?[)\]]\s*/g, ' ') // (Rebroadcast), [TV]…
        .replace(/^[#\s]+/, '')
        .split(/\s*[:：]\s+/)[0]
        .replace(/\s+/g, ' ')
        .trim();
    // Muy corto («Pokemon») encontraría otra serie: mejor sin portada.
    return v && v !== name && normTitle(v).length >= 12 ? v : null;
}

// «II», «III»… → «2», «3»… al final del título o antes de «:», «-» o «(»
// (AniList y Anison no siempre escriben igual las secuelas). Sin «V» ni «X»
// sueltas: «Beyblade X» no es «Beyblade 10».
const ROMAN = { ii: '2', iii: '3', iv: '4', vi: '6', vii: '7', viii: '8', ix: '9' };
const romanToArabic = t => String(t || '').replace(/\b(viii|vii|iii|ii|iv|vi|ix)\b(?=\s*(?:$|[:\-–(]))/gi, m => ROMAN[m.toLowerCase()]);

const normTitle = t =>
    romanToArabic(t)
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9぀-ヿ一-鿿]/g, '');

function previousSeason(season, year) {
    const order = ['winter', 'spring', 'summer', 'fall'];
    const i = order.indexOf(String(season).toLowerCase());
    return i > 0 ? { season: order[i - 1], year } : { season: 'fall', year: Number(year) - 1 };
}

// Parecido entre dos títulos normalizados (coeficiente de Dice con pares de letras).
function titleSimilarity(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    // Otra temporada o secuela («6th» / «7th», «II» aparte): nunca es el mismo.
    const nums = t => (t.match(/\d+/g) || []).join(',');
    if (nums(a) !== nums(b)) return 0;
    const pairs = t => {
        const m = new Map();
        for (let i = 0; i < t.length - 1; i++) {
            const p = t.slice(i, i + 2);
            m.set(p, (m.get(p) || 0) + 1);
        }
        return m;
    };
    const pa = pairs(a),
        pb = pairs(b);
    let common = 0;
    pa.forEach((n, p) => {
        common += Math.min(n, pb.get(p) || 0);
    });
    return (2 * common) / (Math.max(1, a.length - 1) + Math.max(1, b.length - 1));
}

// Todos los animes de una temporada en AniList (hasta 300).
async function fetchSeasonMedia(season, year) {
    const all = [];
    for (let page = 1; page <= 6; page++) {
        const json = await fetchAnilistRetrying(
            'query($p: Int, $season: MediaSeason, $year: Int) { Page(page: $p, perPage: 50) { pageInfo { hasNextPage } media(season: $season, seasonYear: $year, type: ANIME) { id title { romaji english native } synonyms coverImage { large } } } }',
            { p: page, season: String(season).toUpperCase(), year: Number(year) }
        );
        const pg = json?.data?.Page;
        if (!pg) break;
        all.push(...(pg.media || []));
        if (!pg.pageInfo?.hasNextPage) break;
    }
    return all;
}

// Cruza nombres con el listado: título exacto (normalizado) y, si no, el
// mismo título sin adornos o uno que empiece igual (mínimo 10 caracteres).
function matchSeasonMedia(names, media) {
    const index = media.map(m => ({
        m,
        keys: [m.title?.romaji, m.title?.english, m.title?.native, ...(m.synonyms || [])].map(normTitle).filter(Boolean)
    }));
    const out = {};
    names.forEach(n => {
        const tries = [normTitle(n), normTitle(titleVariant(n))].filter(Boolean);
        let hit = null;
        for (const k of tries) {
            hit = index.find(e => e.keys.includes(k));
            if (hit) break;
        }
        if (!hit) {
            const k = tries[0];
            const candidates = index.filter(e =>
                e.keys.some(x => Math.min(x.length, k.length) >= 10 && (x.startsWith(k) || k.startsWith(x)))
            );
            if (candidates.length === 1) hit = candidates[0];
        }
        if (!hit) {
            // Escrituras distintas («Walküre» / «Valkyrie», «xx» / «×××»…): el
            // más parecido, solo si se parece mucho y claramente más que el resto.
            const scored = index
                .map(e => ({ e, score: Math.max(...e.keys.map(x => Math.max(...tries.map(k => titleSimilarity(k, x))))) }))
                .sort((x, y) => y.score - x.score);
            if (scored[0] && scored[0].score >= 0.75 && (!scored[1] || scored[0].score - scored[1].score >= 0.1)) hit = scored[0].e;
        }
        if (hit) out[n] = { id: hit.m.id, img: hit.m.coverImage?.large };
    });
    return out;
}

// Petición a AniList que espera y reintenta si AniList pide una pausa
// (429). Devuelve null si al final no hay respuesta.
async function fetchAnilistRetrying(query, vars) {
    try {
        return await fetchAnilist(query, vars, { retries: 3, priority: 'high', onWait: anilistWaitNotice });
    } catch (e) {
        anilistFailures++;
        return null;
    }
}

let anilistFailures = 0; // peticiones que no obtuvieron respuesta
let anilistNoticeAt = 0;
function anilistWaitNotice(secs) {
    if (Date.now() - anilistNoticeAt < 20000) return; // un aviso, no uno por petición
    anilistNoticeAt = Date.now();
    toast(`AniList pide una pausa (límite de peticiones). Sigo en ${secs} s…`, { type: 'info' });
}

// --- Portadas que faltan ---
// Los animes de tu lista solo traían la portada si ya estaba guardada en el
// dispositivo, y las búsquedas cortadas por AniList se quedaban sin ella.
// Se piden por ID (50 por consulta) y, sin ID, se vuelve a buscar el nombre.
// Va en segundo plano: las portadas aparecen según llegan.
let coverFillFor = null; // lista de temas cuyas portadas se están pidiendo

async function fillMissingCovers() {
    if (coverFillFor === state.items) return;
    state.items.forEach(i => {
        if (i.img && !isRealCover(i.img)) i.img = null; // el «?» guardado como portada
    });
    // Sin portada tras una búsqueda que sí respondió: no insistir en 12 h.
    const missing = state.items.filter(i => !i.img && !(i.coverTriedAt > Date.now() - 12 * 3600 * 1000));
    if (!missing.length) return;
    const items = state.items;
    coverFillFor = items;
    const failuresBefore = anilistFailures;
    try {
        const byName = [...new Set(missing.filter(i => !i.anilistId).map(i => i.anime))];
        if (byName.length) {
            const found = await resolveAnilistMedia(byName, () => {}, rankerSeasonInfo() || {});
            missing.forEach(i => {
                const m = !i.anilistId && found[i.anime];
                if (m) {
                    i.anilistId = m.id;
                    if (m.img) i.img = m.img;
                }
            });
        }
        const ids = [...new Set(missing.filter(i => !i.img && i.anilistId).map(i => i.anilistId))];
        for (let k = 0; k < ids.length; k += 50) {
            const chunk = ids.slice(k, k + 50);
            const json = await fetchAnilistRetrying(
                'query($ids: [Int]) { Page(page: 1, perPage: 50) { media(id_in: $ids, type: ANIME) { id coverImage { large } } } }',
                { ids: chunk }
            );
            (json?.data?.Page?.media || []).forEach(m => {
                const img = m.coverImage?.large;
                if (!img) return;
                try {
                    localStorage.setItem(`cover_id_${m.id}`, img);
                } catch (e) {
                    /* almacenamiento lleno */
                }
                missing.forEach(i => {
                    if (i.anilistId === m.id && !i.img) i.img = img;
                });
            });
        }
    } finally {
        if (coverFillFor === items) coverFillFor = null;
    }
    if (state.items !== items) return; // se empezó otro ranking mientras tanto
    // Si AniList no respondió (límite, sin conexión), se vuelve a intentar la próxima vez.
    if (anilistFailures === failuresBefore) {
        missing.forEach(i => {
            if (!i.img) i.coverTriedAt = Date.now();
        });
    }
    save();
    // Se cambian solo las imágenes (sin redibujar: no se corta ningún vídeo).
    missing.forEach(i => {
        if (!i.img) return;
        document.querySelectorAll(`#rankerView img[data-cover-for="${CSS.escape(i.id)}"]`).forEach(img => {
            img.src = i.img;
        });
    });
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
        const found = await resolveAnilistMedia(
            names,
            (done, total) => {
                btn.textContent = `Buscando animes… ${done}/${total}`;
            },
            { season: season.key, year }
        );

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
        state.season = { season: season.key, year };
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
    return `<span class="img-container ${size}"><img src="${esc(item.img || FALLBACK_IMG)}" data-cover-for="${esc(item.id)}" class="img-thumb" alt="" loading="lazy" onerror="this.onerror=null; this.src='${FALLBACK_IMG}';"></span>`;
}

// --- Paso 2: valorar (✕ fuera / ★ / ★★ / ★★★) en una sola pasada ---
const RATE_LABELS = { 0: 'Fuera', 1: '1 estrella', 2: '2 estrellas', 3: '3 estrellas' };

// Valor de un tema: -1 fuera, 0 sin valorar, 1-3 estrellas.
const rateOf = s => (!s.keep ? -1 : s.stars || 0);
const isUnrated = s => s.keep && !s.stars;

function rateButtonsHTML(s, withKeys = false) {
    const v = rateOf(s);
    const btn = (val, text, key) =>
        `<button type="button" class="rate-btn ${val === -1 ? 'rate-out' : 'rate-star'}" data-rate="${val}" aria-pressed="${v === val}" aria-label="${RATE_LABELS[Math.max(0, val)]}${withKeys ? ` (tecla ${key})` : ''}" onclick="rateItem(${jsArg(s.id)}, ${val})">${text}${withKeys ? `<span class="rate-key" aria-hidden="true">${key}</span>` : ''}</button>`;
    return `<div class="ranker-rate" role="group" aria-label="Valoración de ${esc(s.label)}">${btn(-1, '✕', '0')}${btn(1, '★', '1')}${btn(2, '★★', '2')}${btn(3, '★★★', '3')}</div>`;
}

function rateCardHTML(s) {
    const v = rateOf(s);
    return `
        <div class="list-item ranker-card ${v === -1 ? 'item-discard' : v > 0 ? 'item-keep' : ''}" data-id="${esc(s.id)}">
            ${coverHTML(s)}
            <div class="ranker-info">${itemMetaHTML(s)}</div>
            <div class="ranker-actions">
                ${openingPlayerHTML(s)}
                ${rateButtonsHTML(s)}
            </div>
        </div>`;
}

// Cuántos hay en cada nivel y dónde cae el corte.
function ratingSummary() {
    const counts = { 3: 0, 2: 0, 1: 0 };
    let out = 0,
        unrated = 0;
    state.items.forEach(s => {
        const v = rateOf(s);
        if (v === -1) out++;
        else if (v === 0) unrated++;
        else counts[v]++;
    });
    const cut = rankerCut();
    const rated = counts[3] + counts[2] + counts[1];
    let closesAt = null,
        seats = 0,
        acc = 0;
    if (cut) {
        for (const t of TIERS) {
            if (acc + counts[t] >= cut) {
                closesAt = t;
                seats = cut - acc;
                break;
            }
            acc += counts[t];
        }
    }
    return { counts, out, unrated, cut, rated, closesAt, seats };
}

function ratingSummaryText() {
    const r = ratingSummary();
    const w = themeWord(true);
    const parts = [`★★★ ${r.counts[3]}`, `★★ ${r.counts[2]}`, `★ ${r.counts[1]}`, `✕ ${r.out}`];
    if (r.unrated) parts.push(`sin valorar ${r.unrated}`);
    let cutText;
    if (!r.cut) cutText = `Sin corte: se ordenan los ${r.rated} ${w} con estrellas.`;
    else if (r.closesAt === null)
        cutText = `Top ${r.cut}: de momento hay ${r.rated} con estrellas; faltan ${r.cut - r.rated} para llenarlo.`;
    else {
        const lower = TIERS.filter(t => t < r.closesAt && r.counts[t]);
        const skip = lower.length ? ` Los de ${lower.map(t => '★'.repeat(t)).join(' y ')} no hace falta compararlos.` : '';
        cutText =
            r.seats === r.counts[r.closesAt]
                ? `Top ${r.cut}: se llena justo con ${'★'.repeat(r.closesAt)}.${skip}`
                : `Top ${r.cut}: se cierra en ${'★'.repeat(r.closesAt)} (${r.seats} plazas para ${r.counts[r.closesAt]}).${skip}`;
    }
    const head = [state.source, `${state.items.length} ${w}`].filter(Boolean).join(' · ');
    return `${head}: ${parts.join(' · ')}. ${cutText}`;
}

function updateRatingSummary() {
    const el = document.getElementById('ranker-discard-count');
    if (el) el.textContent = ratingSummaryText();
    const input = document.getElementById('rankerCut');
    if (input && document.activeElement !== input) input.value = rankerCut();
    const word = document.getElementById('rankerCutWord');
    if (word) word.textContent = themeWord(true);
}

function renderRating() {
    updateRatingSummary();
    const focus = state.rateMode === 'focus';
    document.querySelectorAll('#rankerView [data-rate-mode]').forEach(b => {
        b.setAttribute('aria-pressed', String(b.dataset.rateMode === state.rateMode));
    });
    const list = document.getElementById('discard-list'),
        box = document.getElementById('rating-focus');
    list.hidden = focus;
    box.hidden = !focus;
    if (focus) {
        list.innerHTML = '';
        renderFocus();
    } else {
        box.innerHTML = '';
        list.innerHTML = state.items.map(rateCardHTML).join('');
    }
}

function setRateMode(mode) {
    stopAllOpenings();
    state.rateMode = mode === 'focus' ? 'focus' : 'list';
    if (state.rateMode === 'focus') {
        // Empieza por el primero sin valorar.
        const i = state.items.findIndex(isUnrated);
        state.focusIndex = i === -1 ? Math.min(state.focusIndex || 0, state.items.length - 1) : i;
    }
    save();
    renderRating();
}

function setRankerCut(value) {
    const raw = String(value).trim();
    state.cut = raw === '' ? null : Math.max(0, parseInt(raw, 10) || 0);
    save();
    if (state.step === 3) renderDuel();
    else updateRatingSummary();
}

function rateItem(id, val) {
    const item = itemById(String(id));
    if (!item) return;
    if (val === -1) {
        // ✕ alterna entre «fuera» y «sin valorar».
        if (item.keep) {
            item.keep = false;
            item.stars = 0;
        } else item.keep = true;
    } else {
        item.stars = item.keep && item.stars === val ? 0 : val;
        item.keep = true;
    }
    save();
    if (state.rateMode === 'focus') {
        // Al valorar pasa solo al siguiente sin valorar.
        if (rateOf(item) !== 0) focusNext(true);
        else renderFocus();
        updateRatingSummary();
        return;
    }
    // En la lista se actualiza solo esa tarjeta (así no se corta el vídeo).
    const card = document.querySelector(`#discard-list .ranker-card[data-id="${CSS.escape(item.id)}"]`);
    if (card) {
        const v = rateOf(item);
        card.classList.toggle('item-discard', v === -1);
        card.classList.toggle('item-keep', v > 0);
        card.querySelectorAll('.rate-btn').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.rate) === v)));
    }
    updateRatingSummary();
}

// Compatibilidad: ✔/✕ y estrellas sueltas.
function markItem(id) {
    const item = itemById(String(id));
    if (!item) return;
    item.keep = !item.keep;
    if (!item.keep) item.stars = 0;
    save();
    renderRating();
}

function setStars(id, val) {
    rateItem(id, val);
}

// --- Modo «uno a uno» ---
function focusNext(onlyUnrated = false) {
    const n = state.items.length;
    if (!n) return;
    let next = -1;
    if (onlyUnrated) {
        for (let k = 1; k <= n; k++) {
            const i = (state.focusIndex + k) % n;
            if (isUnrated(state.items[i])) {
                next = i;
                break;
            }
        }
    }
    if (next === -1) next = onlyUnrated ? state.focusIndex : Math.min(n - 1, state.focusIndex + 1);
    state.focusIndex = next;
    save();
    renderFocus();
}

function focusPrev() {
    state.focusIndex = Math.max(0, (state.focusIndex || 0) - 1);
    save();
    renderFocus();
}

function renderFocus() {
    stopAllOpenings();
    const box = document.getElementById('rating-focus');
    if (!box) return;
    const n = state.items.length;
    if (!n) {
        box.innerHTML = '';
        return;
    }
    const i = Math.max(0, Math.min(state.focusIndex || 0, n - 1));
    state.focusIndex = i;
    const s = state.items[i];
    const left = state.items.filter(isUnrated).length;
    const player = s.video
        ? `<video class="opening-video ranker-focus-video" src="${esc(s.video)}" controls autoplay playsinline preload="auto"></video>`
        : openingPlayerHTML(s);
    box.innerHTML = `
        <div class="ranker-focus ranker-card ${rateOf(s) === -1 ? 'is-out' : ''}" data-id="${esc(s.id)}">
            <p class="ranker-progress-text">${themeWord()[0].toUpperCase() + themeWord().slice(1)} ${i + 1} de ${n} · ${left ? `faltan ${left} por valorar` : '✔ todo valorado'}</p>
            <div class="ranker-focus-head">
                ${coverHTML(s, 'ranker-duel-cover')}
                <div class="ranker-info">${itemMetaHTML(s)}</div>
            </div>
            ${player}
            ${rateButtonsHTML(s, true)}
            <div class="ranker-focus-nav">
                <button type="button" class="chip-btn chip-btn--sm" onclick="focusPrev()" ${i === 0 ? 'disabled' : ''}>← Anterior</button>
                <button type="button" class="chip-btn chip-btn--sm" onclick="focusNext()" ${i === n - 1 ? 'disabled' : ''}>Siguiente →</button>
            </div>
            ${left ? '' : `<button type="button" class="btn" onclick="startDuels()">⚔️ Todo valorado: comenzar duelos</button>`}
        </div>`;
    const video = box.querySelector('video');
    if (video) {
        video.onerror = () => toast(`No se pudo reproducir este ${themeWord()}.`, { type: 'error' });
        const p = video.play && video.play();
        if (p && p.catch) p.catch(() => {}); // el navegador puede bloquear el autoplay
    }
}

// --- Paso 3: duelos con corte ---
// Duelos necesarios (como máximo) para elegir posición entre n huecos.
const log2c = n => (n <= 1 ? 0 : Math.ceil(Math.log2(n)));

// Plazas del top que le quedan a un nivel (los de arriba ya están cerrados).
function tierCapacity(tier) {
    const cut = rankerCut();
    if (!cut) return Infinity;
    let used = 0;
    for (const t of TIERS) {
        if (t === tier) break;
        used += state.sorted[t].length;
    }
    return Math.max(0, cut - used);
}

// Contra quién se mide el tema actual. Con el nivel lleno, primero contra
// el último puesto: si pierde, queda fuera con un solo duelo.
function duelOpponentIndex(c = state.current) {
    const list = state.sorted[c.tier];
    if (list.length >= tierCapacity(c.tier) && c.hi === list.length) return c.hi - 1;
    return Math.floor((c.lo + c.hi) / 2);
}

function duelOpponent() {
    return state.current ? state.sorted[state.current.tier][duelOpponentIndex()] : null;
}

// Cota de los duelos que faltan (para la barra de progreso).
function remainingDuels() {
    const cut = rankerCut();
    let used = 0,
        total = 0;
    for (const t of TIERS) {
        const cap = cut ? Math.max(0, cut - used) : Infinity;
        let len = Math.min(state.sorted[t].length, cap);
        const c = state.current && state.current.tier === t ? state.current : null;
        if (c) {
            const full = len >= cap;
            total += full && c.hi === len ? 1 + log2c(c.hi - c.lo) : log2c(c.hi - c.lo + 1);
            if (!full) len++;
        }
        state.queue
            .filter(e => e.tier === t)
            .forEach(e => {
                const f = Math.min(e.floor || 0, len);
                if (cap === 0 || f >= cap) return;
                if (len < cap) {
                    total += len ? log2c(len - f + 1) : 0;
                    len++;
                } else total += 1 + log2c(cap - f);
            });
        used += len;
    }
    return total;
}

function startDuels() {
    const rated = state.items.filter(s => s.keep && s.stars > 0);
    if (rated.length < 2) return toast(`Da estrellas al menos a 2 ${themeWord(true)} para empezar los duelos.`, { type: 'error' });
    const unrated = state.items.filter(isUnrated).length;
    if (unrated) toast(`${unrated} sin valorar no entran en los duelos.`, { type: 'info' });
    state.sorted = emptyTiers();
    state.dropped = emptyTiers();
    state.queue = TIERS.flatMap(t => rated.filter(s => s.stars === t).map(s => ({ id: s.id, tier: t, floor: 0 })));
    state.current = null;
    state.history = [];
    state.result = null;
    state.exported = null;
    state.duelsDone = 0;
    state.totalDuels = remainingDuels();
    advanceInsertion();
    goToStep(3);
}

// Prepara el siguiente duelo (o termina).
function advanceInsertion() {
    while (!state.current && state.queue.length) {
        const { id, tier, floor = 0 } = state.queue.shift();
        if (!itemById(id)) continue;
        const list = state.sorted[tier];
        const cap = tierCapacity(tier);
        while (list.length > cap) state.dropped[tier].push(list.pop());
        const lo = Math.min(floor, list.length);
        if (lo >= cap) {
            state.dropped[tier].push(id); // el top ya está lleno con temas mejores: sin duelo
            continue;
        }
        if (lo === list.length) {
            list.push(id); // el primero de su nivel, o ya se sabe que va detrás de todos
            continue;
        }
        state.current = { id, tier, lo, hi: list.length };
    }
    if (!state.current && !state.queue.length) {
        state.result = TIERS.flatMap(t => state.sorted[t]);
    }
}

function snapshotDuels() {
    state.history.push(
        JSON.stringify({
            sorted: state.sorted,
            dropped: state.dropped,
            queue: state.queue,
            current: state.current,
            duelsDone: state.duelsDone,
            totalDuels: state.totalDuels,
            result: state.result
        })
    );
    if (state.history.length > 60) state.history.shift();
}

// true: gana el tema nuevo (tarjeta 1) · false: gana el otro · 'tie': igual / no sé.
function vote(outcome) {
    const c = state.current;
    if (!c) return;
    snapshotDuels();
    const mid = duelOpponentIndex(c);
    if (outcome === 'tie') c.lo = c.hi = mid + 1;
    else if (outcome) c.hi = mid;
    else c.lo = mid + 1;
    state.duelsDone++;
    if (c.lo >= c.hi) {
        const list = state.sorted[c.tier],
            cap = tierCapacity(c.tier);
        if (c.lo >= cap) state.dropped[c.tier].push(c.id);
        else {
            list.splice(c.lo, 0, c.id);
            while (list.length > cap) state.dropped[c.tier].push(list.pop());
        }
        state.current = null;
        advanceInsertion();
    }
    save();
    renderDuel();
}

function undoDuel() {
    const last = state.history.pop();
    if (!last) return;
    Object.assign(state, { dropped: emptyTiers(), result: null }, JSON.parse(last), { exported: null });
    save();
    renderDuel();
}

const droppedCount = () => TIERS.reduce((n, t) => n + ((state.dropped && state.dropped[t]) || []).length, 0);

// Puestos que entran en el top (para exportar, descargar y copiar).
function topIds() {
    if (!state.result) return [];
    const cut = rankerCut();
    return cut ? state.result.slice(0, cut) : state.result.slice();
}

// Con un corte mayor que lo ya ordenado, vuelven a entrar los que se
// quedaron fuera (se sabe que van detrás de todo lo ordenado).
function canExpandRanking() {
    const cut = rankerCut();
    return !!(state.result && droppedCount() && (!cut || cut > state.result.length));
}

function expandRanking() {
    if (!canExpandRanking()) return;
    snapshotDuels();
    state.queue = TIERS.flatMap(t => state.dropped[t].map(id => ({ id, tier: t, floor: state.sorted[t].length })));
    state.dropped = emptyTiers();
    state.result = null;
    state.exported = null;
    advanceInsertion();
    state.totalDuels = state.duelsDone + remainingDuels();
    save();
    renderDuel();
}

function rankerCutControlHTML() {
    const cut = rankerCut();
    const total = state.result.length;
    const more = canExpandRanking();
    const pending = droppedCount();
    return `
        <div class="ranker-cut ranker-cut--final">
            <label>Top <input type="number" id="rankerFinalCut" min="0" max="999" value="${cut}" onchange="setRankerCut(this.value)" aria-describedby="rankerFinalCutHelp"></label>
            <span class="ranker-help ranker-help--small" id="rankerFinalCutHelp">${
                more
                    ? `Hay ${total} ordenados y ${pending} fuera del top.`
                    : `Se exportan, descargan y copian los ${topIds().length} primeros${total > topIds().length ? ` de ${total}` : ''}. 0 = todos.`
            }</span>
            ${more ? `<button type="button" class="chip-btn accent-yellow" id="btn-ranker-expand" onclick="expandRanking()">⚔️ Seguir con duelos hasta el top ${cut || total + pending}</button>` : ''}
        </div>`;
}

function renderDuel() {
    stopAllOpenings();
    const box = document.getElementById('duel-box'),
        fill = document.getElementById('progress-fill');
    if (state.result) {
        fill.style.width = '100%';
        const shown = topIds().length;
        box.innerHTML = `
            <h3>🏆 Tu top ${shown} de ${themeWord(true)}${state.source ? ` · ${esc(state.source)}` : ''}</h3>
            ${rankerCutControlHTML()}
            <div class="ranker-final">${state.result
                .map((id, i) => {
                    const s = itemById(id);
                    return s
                        ? `
                <div class="list-item ranker-card ${i >= shown ? 'ranker-out-of-cut' : ''}">
                    <strong class="ranker-pos">#${i + 1}</strong>${coverHTML(s)}
                    <div class="ranker-info">${itemMetaHTML(s)}</div>
                    <div class="ranker-actions">${openingPlayerHTML(s)}</div>
                </div>`
                        : '';
                })
                .join('')}</div>
            <div class="ranker-final-actions">
                <button type="button" class="chip-btn accent-green" id="btn-ranker-export" onclick="exportRankerToSheets()">📤 Exportar top ${shown} a Google Sheets</button>
                <button type="button" class="chip-btn accent-magenta" id="btn-ranker-download" onclick="downloadRankerVideos()">⬇️ Descargar vídeos</button>
                ${
                    topIds().some(id => {
                        const it = itemById(id);
                        return it && !it.video && it.anilistId;
                    })
                        ? '<button type="button" class="chip-btn accent-cyan" id="btn-ranker-retry-videos" onclick="retryAnimeThemes()">🔄 Buscar vídeos en AnimeThemes</button>'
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
    const oppIndex = duelOpponentIndex(c);
    const a = itemById(c.id),
        b = itemById(list[oppIndex]);
    const left = remainingDuels();
    const pct = Math.min(99, Math.round((state.duelsDone / Math.max(1, state.duelsDone + left)) * 100));
    fill.style.width = pct + '%';
    const cut = rankerCut();
    const above = TIERS.filter(t => t > c.tier).reduce((n, t) => n + state.sorted[t].length, 0);
    const forLast = cut && list.length >= tierCapacity(c.tier) && c.hi === list.length;
    const context = forLast ? ` · por el puesto ${above + oppIndex + 1} del top ${cut}` : cut ? ` · top ${cut}` : '';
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
        <p class="ranker-progress-text">Duelo ${state.duelsDone + 1} · como máximo quedan ${Math.max(1, left)} · nivel ${'★'.repeat(c.tier)}${context}</p>
        <div class="ranker-duel">${card(a, true, '1')}<div class="ranker-vs">VS</div>${card(b, false, '2')}</div>
        <div class="ranker-duel-actions">
            <button type="button" class="chip-btn ranker-tie" onclick="vote('tie')" aria-label="Igual o no sé (tecla 3)">🤷 Igual / no sé <span class="ranker-key-inline" aria-hidden="true">3</span></button>
            ${state.history.length ? '<button type="button" class="chip-btn accent-yellow" onclick="undoDuel()" aria-label="Deshacer último duelo (tecla Z)">↶ Deshacer <span class="ranker-key-inline" aria-hidden="true">Z</span></button>' : ''}
        </div>
        <div class="ranker-preload" hidden>${preloadNextDuelHTML(c)}</div>`;
}

// Los dos rivales posibles del siguiente duelo: se pide solo el principio
// del vídeo para que arranque antes, sin gastar datos de más.
function preloadNextDuelHTML(c) {
    const list = state.sorted[c.tier];
    const mid = duelOpponentIndex(c);
    const next = [];
    [
        { lo: c.lo, hi: mid },
        { lo: mid + 1, hi: c.hi }
    ].forEach(r => {
        if (r.lo < r.hi) next.push(list[duelOpponentIndex({ ...c, ...r })]);
    });
    return next
        .map(id => itemById(id))
        .filter(s => s && s.video)
        .map(s => `<video preload="metadata" muted src="${esc(s.video)}"></video>`)
        .join('');
}

// Exporta el ranking terminado a una hoja de cálculo nueva en tu Drive
// (Apps Script v6): A "#", B "Anime", C "Song" ("Canción" by Artista).
async function exportRankerToSheets() {
    const ids = topIds();
    if (!ids.length) return;
    const rows = ids
        .map(id => itemById(id))
        .filter(Boolean)
        .map(s => ({ anime: s.anime, song: s.song || '', artists: s.artists || '' }));
    // «Top N» en el nombre: Plantillas lo usa para saber cuántos puestos entran.
    const title = ['OTAKU HUB', `Ranking de ${themeWord(true)}`, `Top ${rows.length}`, state.source, new Date().toISOString().slice(0, 10)]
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

// [{ pos, item, url, file }] en el orden del ranking (solo con vídeo de AnimeThemes).
function rankerVideoList() {
    return rankerDownloadList().filter(v => v.source === 'animethemes');
}

// Todos los puestos del top con de dónde sale su vídeo:
// - 'youtube': el enlace de YouTube que hayas pegado para ese puesto (yt-dlp);
// - 'animethemes': vídeo directo de su API (sin créditos y buena calidad);
// - 'buscar': ni lo uno ni lo otro; el script de Windows lo busca en la web
//   de AnimeThemes y, si no está, lo lista para que pegues su enlace.
// Ya no se busca en YouTube a ciegas: el primer resultado a menudo no era el bueno.
function rankerDownloadList() {
    const ids = topIds();
    if (!ids.length) return [];
    const width = Math.max(2, String(ids.length).length);
    return ids
        .map((id, i) => ({ pos: i + 1, item: itemById(id) }))
        .filter(v => v.item)
        .map(v => {
            const parts = [String(v.pos).padStart(width, '0'), v.item.anime, v.item.slug, v.item.song].filter(Boolean);
            const base = safeFileName(parts.join(' - '));
            const prefix = String(v.pos).padStart(width, '0');
            const link = youtubeLink(v.item.videoLink);
            if (link) return { ...v, source: 'youtube', url: link, base, prefix, file: `${base}.mp4` };
            if (v.item.video) {
                const url = v.item.download || v.item.video;
                const m = String(url).match(/\.(webm|mp4)(?:$|\?)/i);
                return { ...v, source: 'animethemes', url, base, prefix, file: `${base}.${m ? m[1].toLowerCase() : 'webm'}` };
            }
            return { ...v, source: 'buscar', url: '', base, prefix, file: `${base}.webm` };
        });
}

function youtubeQuery(item) {
    const kind = /^ED/i.test(item.slug || '') || rankerKind() === 'ED' ? 'ending' : 'opening';
    return [item.anime, kind, item.song, item.artists].filter(Boolean).join(' ');
}

// Solo enlaces de YouTube (o youtu.be); cualquier otra cosa se ignora.
function youtubeLink(value) {
    const v = String(value || '').trim();
    return /^https:\/\/(www\.|m\.|music\.)?(youtube\.com\/(watch\?|shorts\/|live\/)|youtu\.be\/)\S+$/i.test(v) ? v : '';
}

function setVideoLink(id, value) {
    const item = itemById(String(id));
    if (!item) return;
    const v = String(value || '').trim();
    if (v && !youtubeLink(v)) {
        toast('Pega un enlace de YouTube (youtube.com/watch?… o youtu.be/…).', { type: 'error' });
        return;
    }
    item.videoLink = v;
    save();
    if (rankerVideoFallback) renderDuel();
}

// AnimeThemes caído al cargar: se puede volver a buscar sin rehacer el ranking.
async function retryAnimeThemes() {
    const items = topIds()
        .map(itemById)
        .filter(i => i && !i.video && i.anilistId);
    if (!items.length) return;
    const btn = document.getElementById('btn-ranker-retry-videos');
    if (btn) btn.disabled = true;
    const kind = rankerKind();
    let found = 0;
    try {
        const ids = [...new Set(items.map(i => i.anilistId))];
        for (let k = 0; k < ids.length; k++) {
            if (btn) btn.textContent = `Buscando en AnimeThemes… ${k + 1}/${ids.length}`;
            const themes = await fetchThemesForAnilistId(ids[k], kind);
            if (themes === null) {
                toast('AnimeThemes sigue sin responder. Puedes descargarlos de YouTube con el script.', { type: 'error' });
                break;
            }
            items
                .filter(i => i.anilistId === ids[k])
                .forEach(i => {
                    const t = i.song ? matchTheme(themes, i.song) : themes.find(x => x.slug === i.slug);
                    if (t && t.video) {
                        i.video = t.video;
                        i.download = t.download;
                        found++;
                    }
                });
            await delay(400);
        }
    } finally {
        save();
        renderDuel();
    }
    if (found) toast(`${found} vídeos encontrados en AnimeThemes.`, { type: 'success' });
}

async function downloadRankerVideos() {
    const all = rankerDownloadList();
    if (!all.length) return;
    const list = all.filter(v => v.source === 'animethemes');
    const withoutVideo = all.length - list.length;
    if (!list.length) {
        return offerVideoFallback(`Ninguno tiene vídeo de AnimeThemes que la app pueda bajar: hazlo con el script.`);
    }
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
    const extra = withoutVideo ? ` ${withoutVideo} sin vídeo de AnimeThemes: bájalos con el script de abajo.` : '';
    if (failed.length) {
        toast(`${done} de ${list.length} vídeos guardados. Fallaron: ${failed.map(v => '#' + v.pos).join(', ')}.${extra}`, {
            type: 'error',
            duration: 10000
        });
    } else {
        toast(`${done} vídeos guardados en la carpeta "${dir.name}".${extra}`, { type: 'success', duration: 8000 });
    }
    // El resto (sin vídeo de la API o con enlace de YouTube): script solo para esos, a la misma carpeta.
    if (withoutVideo) {
        offerVideoFallback(`Faltan ${withoutVideo}.`, { onlyYoutube: true, folder: dir.name });
    }
}

function offerVideoFallback(reason, { onlyYoutube = false, folder = null } = {}) {
    rankerVideoFallback = { key: topIds().join('|'), reason, onlyYoutube, folder };
    renderDuel();
    const box = document.getElementById('ranker-video-fallback');
    if (box) box.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function videoFallbackHTML() {
    if (!rankerVideoFallback || !state.result || rankerVideoFallback.key !== topIds().join('|')) return '';
    const all = fallbackDownloadList();
    const from = v =>
        v.source === 'youtube' ? 'YouTube (tu enlace)' : v.source === 'animethemes' ? 'AnimeThemes' : 'se busca en AnimeThemes';
    return `
        <div class="ranker-fallback" id="ranker-video-fallback" role="region" aria-label="Descargar los vídeos con un script">
            <p><strong>${esc(rankerVideoFallback.reason)}</strong> Descárgalos con el script (${all.length} vídeos, en una carpeta "${esc(fallbackFolderName())}" junto al archivo${rankerVideoFallback.folder ? ': guárdalo donde está esa carpeta para que vayan con los demás' : ''}).</p>
            <ol class="ranker-steps">
                <li><strong>Primero, AnimeThemes:</strong> descarga el script y ejecútalo. Baja de AnimeThemes todo lo que encuentre (el de Windows lo busca también en su web) y al final te dice qué puestos faltan.</li>
                <li><strong>Después, los que falten:</strong> pega aquí el enlace de YouTube de cada puesto que faltó, vuelve a descargar el script y ejecútalo otra vez. Solo baja esos: los vídeos que ya están en la carpeta no se repiten (si uno está mal, bórralo de la carpeta y pega su enlace). Para YouTube hace falta <strong>yt-dlp</strong> (una vez, en PowerShell: <code>winget install --id yt-dlp.yt-dlp -e</code> y <code>winget install --id Gyan.FFmpeg</code>; en Mac: <code>brew install yt-dlp ffmpeg</code>).</li>
            </ol>
            <div class="ranker-links">${all
                .map(
                    v => `
                <label class="ranker-link">
                    <span>#${v.pos} ${esc(v.item.label)} <small>· ${from(v)}</small></span>
                    <input type="url" inputmode="url" placeholder="Enlace de YouTube para el puesto ${v.pos}" value="${esc(v.item.videoLink || '')}" onchange="setVideoLink(${jsArg(v.item.id)}, this.value)">
                    <a href="https://www.youtube.com/results?search_query=${encodeURIComponent(youtubeQuery(v.item))}" target="_blank" rel="noopener">🔎 Buscar en YouTube</a>
                </label>`
                )
                .join('')}</div>
            <div class="ranker-final-actions">
                <button type="button" class="chip-btn accent-cyan" onclick="downloadVideoScript('cmd')">🪟 Script para Windows</button>
                <button type="button" class="chip-btn accent-cyan" onclick="downloadVideoScript('sh')">🍎 Script para Mac / Linux</button>
                <button type="button" class="chip-btn accent-cyan" onclick="downloadVideoScript('txt')">📄 Lista de enlaces</button>
            </div>
            <ul class="ranker-fallback-help">
                <li><strong>Windows:</strong> guarda el archivo en tu escritorio y ábrelo con <strong>doble clic</strong>. Si Windows avisa de que lo ha protegido: «Más información» → «Ejecutar de todas formas». Si lo guarda como «descargar-videos (1).bat» da igual: vale cualquiera.
                    <br>¿No se abre? Descarga <button type="button" class="link-btn" onclick="downloadVideoScript('ps1')">la versión .ps1</button> y, en una ventana de PowerShell, escribe <code>powershell -NoExit -ExecutionPolicy Bypass -File </code> (con un espacio al final), arrastra el archivo a la ventana y pulsa Intro.</li>
                <li><strong>Mac / Linux:</strong> guárdalo en tu escritorio y en Terminal: <code>sh ~/Desktop/descargar-videos.sh</code></li>
                <li><strong>Lista:</strong> un enlace por línea para un gestor de descargas (solo los vídeos de AnimeThemes y tus enlaces).</li>
            </ul>
        </div>`;
}

// Contenido de los archivos del plan B (también lo usan las pruebas).
// Lo que bajan los scripts: todo, o solo lo de YouTube si el resto ya se
// guardó desde el navegador (en la carpeta elegida, para que vayan juntos).
function fallbackDownloadList() {
    const all = rankerDownloadList();
    return rankerVideoFallback && rankerVideoFallback.onlyYoutube ? all.filter(v => v.source !== 'animethemes') : all;
}

function fallbackFolderName() {
    return (rankerVideoFallback && rankerVideoFallback.folder && safeFileName(rankerVideoFallback.folder)) || rankerFolderName();
}

// --- Script de Windows: AnimeThemes por su web cuando la API no responde ---
// La web (animethemes.moe) lleva en cada página de anime un bloque de datos
// con el ID de AniList, los temas, sus canciones y los archivos de vídeo; los
// mismos datos, más ligeros, están en /_next/data/<build>/anime/<slug>.json.
// El navegador no puede leerla (no permite CORS), así que lo hace el script
// en el ordenador: prueba el slug deducido del título y, si no, recorre los
// animes de la temporada del ranking (y la anterior) hasta dar con el ID.
// Elige el vídeo sin texto encima, sin créditos y de más resolución, y lo baja
// de v.animethemes.moe. Si no lo encuentra, lo apunta en «faltan».
// Compatible con Windows PowerShell 5.1 (sin «${…}» para no chocar con JS).
const ANIMETHEMES_WEB_PS1 = String.raw`
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$AT = @{ Build = $null; Slugs = (New-Object System.Collections.ArrayList); Seen = @{}; Map = @{}; Off = $false; Ready = $false; Rotas = 0; Errores = 0; PorTemp = @{} }

function AT-Codigo($Err) {
    try { return [int]$Err.Exception.Response.StatusCode } catch { return 0 }
}

function AT-Texto([string]$Url) {
    # Hasta 3 intentos si falla por algo pasajero (un 404 no se repite).
    for ($i = 1; ; $i++) {
        try {
            $r = Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 30
            # Se decodifica a mano en UTF-8: PowerShell 5.1 no siempre lo hace (tildes, japonés).
            return [Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray())
        } catch {
            if ((AT-Codigo $_) -eq 404 -or $i -ge 3) { throw }
            Start-Sleep -Seconds (3 * $i)
        }
    }
}

function AT-Preparar {
    if ($AT.Ready) { return }
    $AT.Ready = $true
    Write-Host 'Buscando los vídeos en la web de AnimeThemes...'
    foreach ($t in $Temporadas) {
        try { $h = AT-Texto ('https://animethemes.moe/year/' + $t) } catch { continue }
        if (-not $AT.Build -and $h -match '"buildId":"([^"]+)"') { $AT.Build = $Matches[1] }
        foreach ($m in [regex]::Matches($h, 'href="/anime/([a-z0-9_]+)"')) {
            $slug = $m.Groups[1].Value
            if (-not $AT.Slugs.Contains($slug)) { [void]$AT.Slugs.Add($slug) }
        }
    }
    if (-not $AT.Build) {
        try { if ((AT-Texto 'https://animethemes.moe/') -match '"buildId":"([^"]+)"') { $AT.Build = $Matches[1] } } catch { }
    }
    if (-not $AT.Build) {
        $AT.Off = $true
        Write-Host 'La web de AnimeThemes no responde: se usará YouTube.'
    }
}

# Devuelve 'ok', 'rota' (404: la página ya no carga) o 'error' (no respondió).
# Animes de una temporada concreta («2017/summer»), para cuando cada puesto es de un año distinto.
function AT-Temporada([string]$T) {
    if ($AT.PorTemp.ContainsKey($T)) { return $AT.PorTemp[$T] }
    $lista = New-Object System.Collections.ArrayList
    try {
        $h = AT-Texto ('https://animethemes.moe/year/' + $T)
        if (-not $AT.Build -and $h -match '"buildId":"([^"]+)"') { $AT.Build = $Matches[1] }
        foreach ($m in [regex]::Matches($h, 'href="/anime/([a-z0-9_]+)"')) {
            if (-not $lista.Contains($m.Groups[1].Value)) { [void]$lista.Add($m.Groups[1].Value) }
        }
    } catch { }
    $AT.PorTemp[$T] = $lista
    return $lista
}

function AT-Cargar([string]$Slug) {
    if (-not $Slug) { return '' }
    if ($AT.Seen.ContainsKey($Slug)) { return $AT.Seen[$Slug] }
    $AT.Seen[$Slug] = 'error'
    try {
        $j = (AT-Texto ('https://animethemes.moe/_next/data/' + $AT.Build + '/anime/' + $Slug + '.json')) | ConvertFrom-Json
    } catch {
        if ((AT-Codigo $_) -eq 404) { $AT.Seen[$Slug] = 'rota' } else { $AT.Errores++ }
        return $AT.Seen[$Slug]
    }
    $AT.Seen[$Slug] = 'ok'
    $a = $j.pageProps.anime
    if (-not $a) { return 'ok' }
    foreach ($r in @($a.resourcesV2)) {
        if ($r.site -eq 'ANILIST' -and ([string]$r.link) -match '/anime/(\d+)') { $AT.Map[[int]$Matches[1]] = $a }
    }
    return 'ok'
}

function AT-Norm([string]$Texto) { return (([string]$Texto).ToLowerInvariant() -replace '[^a-z0-9]', '') }

function AT-Video($Anime, [string]$Tipo, [int]$Num, [string]$Cancion) {
    $temas = @($Anime.themes | Where-Object { $_.type -eq $Tipo })
    $elegidos = @()
    if ($Cancion) {
        $c = AT-Norm $Cancion
        $elegidos = @($temas | Where-Object {
            $t = $_.song.title
            if ($t -and $t -isnot [string]) { $t = $t.romaji }
            (AT-Norm $t) -eq $c
        })
    }
    if ($elegidos.Count -eq 0) { $elegidos = @($temas | Where-Object { ($_.sequence -as [int]) -eq $Num -or ((-not $_.sequence) -and $Num -eq 1) }) }
    if ($elegidos.Count -eq 0 -and $temas.Count -eq 1) { $elegidos = $temas }
    if ($elegidos.Count -eq 0) { return $null }
    $videos = @()
    foreach ($e in @($elegidos[0].entries)) {
        foreach ($v in @($e.videos.nodes)) { if (([string]$v.basename) -like '*.webm') { $videos += $v } }
    }
    if ($videos.Count -eq 0) { return $null }
    return $videos | Sort-Object @{ Expression = { if ($_.overlap -eq 'NONE') { 0 } else { 1 } } }, @{ Expression = { if ($_.nc) { 0 } else { 1 } } }, @{ Expression = { [int]$_.resolution }; Descending = $true } | Select-Object -First 1
}

# Devuelve $true si lo ha bajado de AnimeThemes, o el motivo por el que no.
function AT-Web([int]$Id, [string]$Tipo, [int]$Num, [string]$Cancion, [string]$Slug, [string]$Salida, [string]$Temporada = '') {
    if (-not $Id) { return 'sin ID de AniList, no se puede buscar en AnimeThemes' }
    if ($Temporada) { $null = AT-Temporada $Temporada }
    AT-Preparar
    if ($AT.Off) { return 'la web de AnimeThemes no responde' }
    $propia = ''
    if (-not $AT.Map.ContainsKey($Id)) { $propia = AT-Cargar $Slug }
    $donde = if ($Temporada) { $AT.PorTemp[$Temporada] } else { $AT.Slugs }
    foreach ($s in @($donde)) {
        if ($AT.Map.ContainsKey($Id)) { break }
        $null = AT-Cargar $s
    }
    if (-not $AT.Map.ContainsKey($Id)) {
        $AT.Rotas = @($AT.Seen.Values | Where-Object { $_ -eq 'rota' }).Count
        if ($propia -eq 'rota') { return 'su página de AnimeThemes ya no carga (su API está caída)' }
        if ($AT.Rotas -gt 0 -or $AT.Errores -gt 0) { return 'no se encontró en la web de AnimeThemes; puede estar entre sus páginas que no cargan por la caída de su API' }
        return 'AnimeThemes no tiene este anime'
    }
    $v = AT-Video $AT.Map[$Id] $Tipo $Num $Cancion
    if (-not $v) { return ('AnimeThemes tiene el anime, pero no este ' + $Tipo + ' (o no tiene vídeo)') }
    try {
        Invoke-WebRequest -UseBasicParsing -Uri ('https://v.animethemes.moe/' + $v.basename) -OutFile $Salida -TimeoutSec 900
        Write-Host ('   AnimeThemes: ' + $v.basename)
        return $true
    } catch {
        Remove-Item -LiteralPath $Salida -ErrorAction SilentlyContinue
        return 'falló la descarga del vídeo de AnimeThemes'
    }
}
`;

// Slug de AnimeThemes deducido del título: «3-nen Z-gumi Ginpachi-sensei» → «3nen_zgumi_ginpachisensei».
function animethemesSlugGuess(title) {
    return String(title || '')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9 ]/g, '')
        .trim()
        .replace(/\s+/g, '_');
}

// Temporadas que recorre el script («2025/fall» y la anterior).
function animethemesWebSeasons() {
    const info = rankerSeasonInfo();
    if (!info) return [];
    const prev = previousSeason(info.season, info.year);
    return [`${info.year}/${info.season}`, `${prev.year}/${prev.season}`];
}

// .bat: se abre con doble clic. La cabecera la lee cmd (lanza PowerShell sin
// el bloqueo de scripts descargados) y PowerShell la toma por un comentario
// <# … #>; después ejecuta el resto del propio archivo. El script usa
// $env:OTAKU_SCRIPT para saber en qué carpeta está.
const CMD_LAUNCHER = [
    '<# : OTAKU HUB',
    '@echo off',
    'set "OTAKU_SCRIPT=%~f0"',
    'powershell -NoProfile -ExecutionPolicy Bypass -Command "iex ([IO.File]::ReadAllText($env:OTAKU_SCRIPT, [Text.Encoding]::UTF8))"',
    'if errorlevel 1 pause',
    'exit /b',
    '#>'
];

// Motivos fijos de «faltan» (los de la web de AnimeThemes los da AT-Web).
const MISSING_WHY = {
    ytFailed: 'yt-dlp no pudo bajar tu enlace de YouTube',
    noYtDlp: 'falta instalar yt-dlp para tu enlace de YouTube',
    atFailed: 'falló la descarga del vídeo de AnimeThemes',
    noId: 'sin ID de AniList, no se puede buscar en AnimeThemes',
    shNoVideo: 'la app no tiene su vídeo de AnimeThemes (este script no busca en su web)'
};

// opts (para otras vistas, como el Top global): list, folder y seasons
// (temporadas de AnimeThemes que recorre el script de Windows).
function buildVideoScript(kind, opts = {}) {
    const list = opts.list || fallbackDownloadList(),
        folder = opts.folder || fallbackFolderName();
    const needsYt = list.some(v => v.source === 'youtube');
    // yt-dlp: hasta 1080p, unido en MP4 (necesita FFmpeg, el mismo del montaje).
    const ytArgs = '--no-playlist -f "bv*[height<=1080]+ba/b[height<=1080]/b" --merge-output-format mp4';
    const missingLabel = v => `#${v.pos} ${v.item.label}${v.item.song ? ` «${v.item.song}»` : ''}`;
    const tip =
        'Pega en la app el enlace de YouTube de cada uno, vuelve a descargar el script y ejecútalo: los que ya están no se repiten.';
    if (kind === 'txt') {
        return (
            list
                .filter(v => v.url)
                .map(v => v.url)
                .join('\n') + '\n'
        );
    }
    if (kind === 'ps1' || kind === 'cmd') {
        const q = t => `'${String(t).replace(/'/g, "''")}'`;
        // La web de AnimeThemes, para los que no tienen vídeo de la API ni enlace (con ID de AniList).
        const viaWeb = v => v.source === 'buscar' && v.item.anilistId;
        const useWeb = list.some(viaWeb);
        const webCall = v => {
            const tipo = /^ED/i.test(v.item.slug || '') || (!v.item.slug && rankerKind() === 'ED') ? 'ED' : 'OP';
            const num = (String(v.item.slug || '').match(/\d+/) || ['1'])[0];
            const temp = v.item.atSeason ? ` ${q(v.item.atSeason)}` : '';
            return `AT-Web ${Number(v.item.anilistId)} ${q(tipo)} ${Number(num)} ${q(v.item.song || '')} ${q(animethemesSlugGuess(v.item.atTitle || v.item.anime))} (Join-Path $dir ${q(v.file)})${temp}`;
        };
        // Cada puesto que falta va con su motivo («#7 Anime «canción» — motivo»).
        const falta = (v, why) => `[void]$Faltan.Add(${q(`${missingLabel(v)} — ${why}`)})`;
        const line = (v, i) => {
            const head = `Write-Host "${i + 1}/${list.length}"; if (Ya-Esta ${q(v.prefix)} ${q(v.base)}) { Write-Host "   Ya está" } else `;
            if (v.source === 'youtube') {
                return `${head}{ if (Get-Command yt-dlp -ErrorAction SilentlyContinue) { Write-Host "   YouTube"; yt-dlp ${ytArgs} -o (Join-Path $dir ${q(v.base + '.%(ext)s')}) ${q(v.url)}; if ($LASTEXITCODE -ne 0) { ${falta(v, MISSING_WHY.ytFailed)} } } else { ${falta(v, MISSING_WHY.noYtDlp)} } }`;
            }
            if (v.source === 'animethemes') {
                const out = `(Join-Path $dir ${q(v.file)})`;
                return `${head}{ try { Invoke-WebRequest -UseBasicParsing -Uri ${q(v.url)} -OutFile ${out}; Write-Host "   AnimeThemes" } catch { Remove-Item -LiteralPath ${out} -ErrorAction SilentlyContinue; ${falta(v, MISSING_WHY.atFailed)} } }`;
            }
            return viaWeb(v)
                ? `${head}{ $r = ${webCall(v)}; if ($r -ne $true) { [void]$Faltan.Add(${q(missingLabel(v) + ' — ')} + $r) } }`
                : `${head}{ ${falta(v, MISSING_WHY.noId)} }`;
        };
        const body = [
            '# OTAKU HUB: descarga los vídeos de tu ranking en una carpeta junto a este archivo.',
            '# Se puede ejecutar varias veces: los puestos que ya tienen su vídeo en la carpeta se saltan.',
            '# Si en un puesto has elegido otro opening, el vídeo anterior pasa a la carpeta «cambiados».',
            '$ErrorActionPreference = "Continue"',
            '$ProgressPreference = "SilentlyContinue"',
            '$base = if ($env:OTAKU_SCRIPT) { Split-Path -Parent $env:OTAKU_SCRIPT } elseif ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }',
            `$dir = Join-Path $base ${q(folder)}`,
            'New-Item -ItemType Directory -Force -Path $dir | Out-Null',
            '$Faltan = New-Object System.Collections.ArrayList',
            '# ¿Ya está el vídeo de ese puesto («07 - …») con el opening elegido? (no cuenta lo que yt-dlp deja a medias)',
            '# Si el que hay es de otro opening, se aparta a «cambiados» (el montaje cogería cualquiera con ese número).',
            'function Ya-Esta([string]$Puesto, [string]$Nombre) {',
            "    $hay = @(Get-ChildItem -LiteralPath $dir -File -ErrorAction SilentlyContinue | Where-Object { $_.Name.StartsWith($Puesto + ' - ') -and $_.Length -gt 0 -and $_.Extension -match '^\\.(webm|mp4|mkv)$' -and $_.Name -notmatch '\\.(f\\d+|temp)\\.' })",
            "    if (@($hay | Where-Object { $_.Name.StartsWith($Nombre + '.') }).Count -gt 0) { return $true }",
            '    foreach ($f in $hay) {',
            "        $otra = Join-Path $dir 'cambiados'",
            '        New-Item -ItemType Directory -Force -Path $otra | Out-Null',
            '        Move-Item -LiteralPath $f.FullName -Destination (Join-Path $otra $f.Name) -Force',
            "        Write-Host ('   Has elegido otro opening: «' + $f.Name + '» pasa a la carpeta cambiados')",
            '    }',
            '    return $false',
            '}',
            ...(needsYt
                ? [
                      'if (-not (Get-Command yt-dlp -ErrorAction SilentlyContinue)) {',
                      '    Write-Host "Falta yt-dlp para tus enlaces de YouTube. Instálalo con:  winget install --id yt-dlp.yt-dlp -e  (y FFmpeg: winget install --id Gyan.FFmpeg)"',
                      '    Write-Host "Después cierra esta ventana y vuelve a ejecutar el script."',
                      '}'
                  ]
                : []),
            ...(useWeb
                ? [
                      `$Temporadas = @(${(opts.seasons || animethemesWebSeasons()).map(q).join(', ')})`,
                      ...ANIMETHEMES_WEB_PS1.trim().split('\n')
                  ]
                : []),
            ...list.map(line),
            'Write-Host ""',
            'if ($Faltan.Count -gt 0) {',
            '    Write-Host ("Faltan " + $Faltan.Count + ":") -ForegroundColor Yellow',
            '    foreach ($f in $Faltan) { Write-Host ("   " + $f) -ForegroundColor Yellow }',
            `    Write-Host ${q(tip)}`,
            '    if ($AT -and ($AT.Rotas -gt 0 -or $AT.Errores -gt 0)) {',
            `        Write-Host ("Nota: " + ($AT.Rotas + $AT.Errores) + ${q(' páginas de AnimeThemes no cargaron porque su API está caída. Cuando vuelva, ejecuta el script otra vez: solo buscará los que faltan.')})`,
            '    }',
            '} else {',
            '    Write-Host "Están todos."',
            '}',
            'Write-Host "Carpeta: $dir"',
            'Read-Host "Pulsa Intro para cerrar"'
        ];
        if (kind === 'ps1') return body.join('\r\n');
        return [...CMD_LAUNCHER, ...body].join('\r\n');
    }
    const q = t => `'${String(t).replace(/'/g, "'\\''")}'`;
    const out = v => q(folder + '/' + v.file);
    return (
        [
            '#!/bin/sh',
            '# OTAKU HUB: descarga los vídeos de tu ranking en una carpeta junto a este archivo.',
            '# Se puede ejecutar varias veces: los puestos que ya tienen su vídeo en la carpeta se saltan.',
            '# Si en un puesto has elegido otro opening, el vídeo anterior pasa a la carpeta «cambiados».',
            'cd "$(dirname "$0")" || exit 1',
            `DIR=${q(folder)}`,
            'mkdir -p "$DIR"',
            'FALTAN=""',
            'ya() { r=1; for f in "$DIR/$1 - "*; do case "$f" in *.f[0-9]*.*|*.temp.*|*.part|*.ytdl) ;; *.webm|*.mp4|*.mkv) [ -s "$f" ] || continue; case "$f" in "$DIR/$2".*) r=0 ;; *) mkdir -p "$DIR/cambiados"; mv -f "$f" "$DIR/cambiados/"; echo "   Has elegido otro opening: ${f##*/} pasa a la carpeta cambiados" ;; esac ;; esac; done; return $r; }',
            'falta() { FALTAN="$FALTAN\\n   $1"; }',
            ...(needsYt
                ? [
                      "command -v yt-dlp >/dev/null 2>&1 || echo 'Falta yt-dlp para tus enlaces de YouTube (Mac: brew install yt-dlp ffmpeg).'"
                  ]
                : []),
            ...list.map((v, i) => {
                const head = `echo '${i + 1}/${list.length}'; if ya ${q(v.prefix)} ${q(v.base)}; then echo '   Ya está'; else `;
                const miss = why => `falta ${q(`${missingLabel(v)} — ${why}`)}`;
                if (v.source === 'youtube')
                    return `${head}yt-dlp ${ytArgs} -o ${q(folder + '/' + v.base + '.%(ext)s')} ${q(v.url)} || ${miss(MISSING_WHY.ytFailed)}; fi`;
                if (v.source === 'animethemes')
                    return `${head}curl -L --fail -o ${out(v)} ${q(v.url)} || { rm -f ${out(v)}; ${miss(MISSING_WHY.atFailed)}; }; fi`;
                return `${head}${miss(MISSING_WHY.shNoVideo)}; fi`;
            }),
            `if [ -n "$FALTAN" ]; then printf 'Faltan:%b\\n' "$FALTAN"; echo ${q(tip)}; else echo 'Están todos.'; fi`,
            `echo ${q('Carpeta: ' + folder)}`
        ].join('\n') + '\n'
    );
}

function downloadVideoScript(kind) {
    const names = { cmd: 'descargar-videos.bat', ps1: 'descargar-videos.ps1', sh: 'descargar-videos.sh', txt: 'enlaces-videos.txt' };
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
    const text = topIds()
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

// Teclado: duelos (1 / 2 / 3 = igual, Z = deshacer) y «uno a uno»
// (0 = fuera, 1-3 estrellas, ← / → para moverse).
document.addEventListener('keydown', e => {
    if (!document.getElementById('rankerView').classList.contains('active')) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (state.step === 3) {
        if (state.current && e.key === '1') vote(true);
        else if (state.current && e.key === '2') vote(false);
        else if (state.current && e.key === '3') vote('tie');
        else if ((e.key === 'z' || e.key === 'Z') && state.history.length) undoDuel();
        return;
    }
    if (state.step === 2 && state.rateMode === 'focus') {
        const s = state.items[state.focusIndex];
        if (!s) return;
        if (e.key === '0' || e.key === 'x' || e.key === 'X') rateItem(s.id, -1);
        else if (['1', '2', '3'].includes(e.key)) rateItem(s.id, Number(e.key));
        else if (e.key === 'ArrowRight') focusNext();
        else if (e.key === 'ArrowLeft') focusPrev();
        else return;
        e.preventDefault();
    }
});

// Al abrir la app: volver al paso en el que se quedó.
document.addEventListener('DOMContentLoaded', () => goToStep(state.step || 1));
