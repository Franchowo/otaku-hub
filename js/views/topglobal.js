// =====================================================================
// TOP GLOBAL (vídeo anual del top 200 de anime)
// ---------------------------------------------------------------------
// 1) CSV de Franchowo Animanga Hub: Position;Title;Previous position;Change
//    (separado por «;» o «,», con comillas si el título lleva el separador).
// 2) Cada título es una franquicia: se busca en AniList y se recorren sus
//    relaciones (secuelas, precuelas, películas, especiales…) para tener
//    todas sus temporadas. La ficha suma los episodios de la serie principal
//    (TV) con un «+» si hay películas, OVAs o especiales, y junta todos sus
//    estudios.
// 3) Por puesto eliges portada (de cualquier temporada), el opening
//    (AnimeThemes, o un enlace de YouTube) y el texto de la canción.
// 4) Plantillas (la negra general, con el cambio de puesto en color donde
//    iría TEMPORADA AÑO), script para bajar los vídeos y montaje del vídeo
//    con cabeceras TOP 200 / 150 / 100 / 50 / 10.
// =====================================================================

const TOPG_KEY = 'top_global_v1';
const TOPG_SECONDS = 10;
// Secciones del vídeo (cada una empieza con su cabecera).
const TOPG_SECTIONS = [
    { id: 'top200', label: 'TOP 200', from: 200, to: 151 },
    { id: 'top150', label: 'TOP 150', from: 150, to: 101 },
    { id: 'top100', label: 'TOP 100', from: 100, to: 51 },
    { id: 'top50', label: 'TOP 50', from: 50, to: 11 },
    { id: 'top10', label: 'TOP 10', from: 10, to: 1 }
];
// Formatos que cuentan como serie principal (el resto suma el «+»).
const TOPG_MAIN_FORMATS = ['TV', 'TV_SHORT'];
// Relaciones que se recorren (misma serie) y las que solo se añaden (sus
// especiales y resúmenes). Spin-offs, versiones alternativas, etc. no.
const TOPG_WALK = ['SEQUEL', 'PREQUEL', 'PARENT'];
const TOPG_LEAF = ['SIDE_STORY', 'SUMMARY'];
const TOPG_FIELDS =
    'id idMal type format episodes status season seasonYear startDate { year month } title { romaji english } synonyms coverImage { extraLarge large } studios(isMain: true) { nodes { name } } nextAiringEpisode { episode } relations { edges { relationType node { id type format title { romaji english } synonyms } } }';

let topG = readStoredJSON(TOPG_KEY, null) || { file: '', year: new Date().getFullYear(), rows: [], media: {} };
// Las listas de canciones de antes (solo MyAnimeList) se vuelven a pedir con
// Anison Charts; la canción elegida se queda.
topG.rows.forEach(r => {
    if (r.malSongs !== undefined) {
        delete r.malSongs;
        delete r.malAll;
    }
});
let topgBusy = false;
const topgRelations = {}; // id → edges (solo en memoria: hacen falta al detectar)

function saveTopG() {
    try {
        localStorage.setItem(TOPG_KEY, JSON.stringify(topG));
    } catch (e) {
        toast('No se pudo guardar el Top global en este navegador (¿almacenamiento lleno?).', { type: 'error' });
    }
}

// --- CSV ---
function parseDelimited(text) {
    const t = String(text || '').replace(/^\uFEFF/, '');
    const first = t.split(/\r?\n/)[0] || '';
    const d = [';', ',', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
    const rows = [];
    let row = [],
        cell = '',
        quoted = false;
    for (let i = 0; i < t.length; i++) {
        const c = t[i];
        if (quoted) {
            if (c === '"' && t[i + 1] === '"') {
                cell += '"';
                i++;
            } else if (c === '"') quoted = false;
            else cell += c;
        } else if (c === '"') quoted = true;
        else if (c === d) {
            row.push(cell);
            cell = '';
        } else if (c === '\n' || c === '\r') {
            if (c === '\r' && t[i + 1] === '\n') i++;
            row.push(cell);
            rows.push(row);
            row = [];
            cell = '';
        } else cell += c;
    }
    if (cell || row.length) {
        row.push(cell);
        rows.push(row);
    }
    return rows.filter(r => r.some(x => String(x).trim()));
}

// Columnas por nombre (en inglés o español); si no, por orden: puesto, título, anterior, cambio.
function parseTopGlobalCsv(text) {
    const rows = parseDelimited(text);
    if (!rows.length) return [];
    const head = rows[0].map(h => (String(h).trim() === '#' ? '#' : normTitle(h)));
    const find = (re, fallback) => {
        const i = head.findIndex(h => re.test(h));
        return i >= 0 ? i : fallback;
    };
    const hasHeader = head.some(h => /position|posicion|title|titulo|anime|change|cambio/.test(h));
    const col = {
        pos: find(/^(#|position|posicion|puesto|rank)/, 0),
        name: find(/title|titulo|anime|nombre/, 1),
        prev: find(/previous|anterior|prev/, 2),
        change: find(/change|cambio/, 3)
    };
    return rows
        .slice(hasHeader ? 1 : 0)
        .map(r => ({
            pos: parseInt(r[col.pos], 10),
            name: String(r[col.name] || '').trim(),
            prev: String(r[col.prev] ?? '').trim(),
            changeRaw: String(r[col.change] ?? '').trim()
        }))
        .filter(r => r.pos > 0 && r.name)
        .sort((a, b) => a.pos - b.pos);
}

// Cambio respecto al año anterior: sube, baja, se mantiene o es nuevo.
// Manda el puesto anterior; si no viene, se deduce de la columna Change.
function topgChange(row) {
    const raw = String(row.changeRaw || '').trim();
    let prev = parseInt(row.prev, 10);
    if (/new/i.test(raw) || (!prev && !raw)) return { kind: 'new' };
    if (!prev) {
        const n = parseInt(raw.replace(/[^\d]/g, ''), 10);
        if (raw === '=' || !n) return { kind: 'new' };
        const down = /^-|▼|↓|down|baja/i.test(raw);
        prev = down ? row.pos - n : row.pos + n;
    }
    const diff = prev - row.pos;
    if (diff > 0) return { kind: 'up', n: diff, prev };
    if (diff < 0) return { kind: 'down', n: -diff, prev };
    return { kind: 'same', n: 0, prev };
}

function topgChangeText(c) {
    if (c.kind === 'new') return 'NEW!';
    if (c.kind === 'same') return `= (${c.prev})`;
    return `${c.kind === 'up' ? '▲' : '▼'} ${c.n} (${c.prev})`;
}

async function loadTopGlobalCsv(file) {
    if (!file) return;
    const text = await file.text();
    const rows = parseTopGlobalCsv(text);
    if (!rows.length) {
        return toast('El CSV no tiene filas con puesto y título (Position;Title;Previous position;Change).', { type: 'error' });
    }
    const old = new Map(topG.rows.map(r => [normTitle(r.name), r]));
    const year = (file.name.match(/(20\d\d)/) || [])[1];
    topG.file = file.name;
    if (year) topG.year = Number(year);
    // Lo ya elegido para un título (portada, opening…) se conserva al cargar el CSV del año siguiente.
    topG.rows = rows.map(r => {
        const prevRow = old.get(normTitle(r.name));
        return prevRow ? { ...prevRow, pos: r.pos, prev: r.prev, changeRaw: r.changeRaw, name: r.name } : { ...r, status: 'pending' };
    });
    saveTopG();
    renderTopGlobal();
    detectTopGlobal();
}

// --- AniList: detección de franquicias ---
function topgCompact(m) {
    const airing = m.nextAiringEpisode ? m.nextAiringEpisode.episode - 1 : null;
    return {
        id: m.id,
        t: m.title?.romaji || m.title?.english || '',
        te: m.title?.english || '',
        f: m.format || '',
        ep: m.episodes || airing || null,
        st: m.status || '',
        y: m.startDate?.year || m.seasonYear || null,
        mo: m.startDate?.month || null,
        s: m.season || '',
        sy: m.seasonYear || null,
        c: m.coverImage?.extraLarge || m.coverImage?.large || '',
        mal: m.idMal || null,
        std: (m.studios?.nodes || []).map(n => n.name).filter(Boolean)
    };
}

const topgSquash = s =>
    String(s || '')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/\([^)]*\)/g, ' ')
        .replace(/[^a-z0-9]+/g, '');
const topgTitles = m => [m.title?.romaji, m.title?.english, ...(m.synonyms || [])].filter(Boolean);

// Pista entre paréntesis del CSV: «(2017)» → año, «(TV)» / «(Movie)» → formato.
function topgHint(name) {
    const inside = (String(name).match(/\(([^)]*)\)/) || [])[1] || '';
    const year = (inside.match(/(19|20)\d\d/) || [])[0];
    const f = /movie|pelicula|film/i.test(inside) ? 'MOVIE' : /\btv\b/i.test(inside) ? 'TV' : /ova/i.test(inside) ? 'OVA' : '';
    return { year: year ? Number(year) : null, format: f };
}

// Elige entre los resultados de AniList: título igual (sin espacios ni
// signos) > empieza igual > parecido, más la pista del paréntesis y la
// popularidad (así «Kimi no Na wa.» es la película y no un anuncio).
function topgPick(name, list) {
    const target = topgSquash(name);
    const hint = topgHint(name);
    let best = null,
        bestScore = -1,
        bestExact = false;
    list.forEach((m, i) => {
        const ts = topgTitles(m).map(topgSquash);
        let s = 0;
        if (ts.includes(target)) s = 100;
        else if (ts.some(t => t.startsWith(target) || (target.startsWith(t) && t.length >= target.length * 0.8))) s = 45;
        else s = Math.max(0, ...topgTitles(m).map(t => titleSimilarity(normTitle(t), normTitle(name)))) * 40;
        if (hint.format && m.format === hint.format) s += 25;
        if (hint.year && (m.seasonYear === hint.year || m.startDate?.year === hint.year)) s += 30;
        s += Math.log10((m.popularity || 0) + 1) * 4 - i * 0.5;
        if (s > bestScore) {
            bestScore = s;
            best = m;
            bestExact = ts.includes(target) && (!hint.year || m.seasonYear === hint.year || m.startDate?.year === hint.year);
        }
    });
    // Seguro solo si el título coincide entero; si no, se prueban otras búsquedas.
    return best ? { media: best, sure: bestExact } : null;
}

async function topgGql(query, variables, status) {
    const json = await fetchAnilist(query, variables, {
        retries: 5,
        priority: 'high',
        onWait: secs => status(`AniList pide esperar (~${secs} s)…`)
    });
    return json && json.data;
}

// Busca los títulos de 10 en 10 (cada petición, 10 búsquedas). Cada nombre
// puede ser un texto o { q, y } (búsqueda limitada a ese año).
async function topgSearchBatch(names, status, year = null) {
    const items = names.map(n => (typeof n === 'object' && n ? n : { q: n, y: year }));
    const q = `query (${items.map((it, k) => `$s${k}: String${it.y ? `, $y${k}: Int` : ''}`).join(', ')}) { ${items
        .map(
            (it, k) =>
                `a${k}: Page(perPage: 8) { media(search: $s${k}${it.y ? `, seasonYear: $y${k}` : ''}, type: ANIME, sort: SEARCH_MATCH) { id format popularity seasonYear startDate { year } title { romaji english } synonyms } }`
        )
        .join(' ')} }`;
    const vars = {};
    items.forEach((it, k) => {
        vars['s' + k] = it.q;
        if (it.y) vars['y' + k] = it.y;
    });
    const data = await topgGql(q, vars, status);
    return items.map((_, k) => (data && data['a' + k] ? data['a' + k].media : []));
}

// Variantes para lo que no sale a la primera (sin paréntesis, primeras
// palabras, la palabra más larga…). Con año en el nombre («(2017)»), primero
// solo en ese año.
function topgVariants(name) {
    const words = String(name)
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\([^)]*\)/g, ' ')
        .replace(/[^A-Za-z0-9 ]+/g, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean);
    if (!words.length) return [];
    const longest = [...words].sort((a, b) => b.length - a.length)[0];
    const tries = [
        ...new Set([
            words.join(' '),
            words.slice(0, 3).join(' '),
            longest,
            words[words.length - 1],
            words[0].slice(0, Math.max(4, Math.ceil(words[0].length / 2)))
        ])
    ];
    const year = topgHint(name).year;
    return (year ? [year, null] : [null]).flatMap(y => tries.map(q => ({ q, y })));
}

// Prueba las variantes de todos los dudosos a la vez, de 10 en 10 por
// petición (antes, una petición por variante y anime: más de una hora con
// el límite de AniList). onFound(fila) avisa de cada uno que aparece.
async function topgSearchFallbacks(rows, status, onFound) {
    const left = rows.map(r => ({ r, tries: topgVariants(r.name) })).filter(x => x.tries.length);
    for (let step = 0; left.length; step++) {
        const turn = left.filter(x => x.tries.length > step);
        if (!turn.length) break;
        for (let i = 0; i < turn.length; i += 10) {
            const part = turn.slice(i, i + 10);
            status(`Probando otras búsquedas… (intento ${step + 1}, ${Math.min(i + 10, turn.length)}/${turn.length})`);
            const results = await topgSearchBatch(
                part.map(x => x.tries[step]),
                status
            );
            for (let k = 0; k < part.length; k++) {
                const pick = topgPick(part[k].r.name, results[k]);
                if (!pick || !pick.sure) continue;
                part[k].r.root = pick.media.id;
                part[k].r.status = 'ok';
                left.splice(left.indexOf(part[k]), 1);
                await onFound(part[k].r);
            }
        }
    }
}

async function topgFetchMedia(ids, status) {
    for (let i = 0; i < ids.length; i += 50) {
        const data = await topgGql(
            `query ($ids: [Int]) { Page(perPage: 50) { media(id_in: $ids) { ${TOPG_FIELDS} } } }`,
            { ids: ids.slice(i, i + 50) },
            status
        );
        (data?.Page?.media || []).forEach(m => {
            topG.media[m.id] = topgCompact(m);
            topgRelations[m.id] = m.relations?.edges || [];
        });
    }
}

// ¿Es de la misma franquicia? Su título empieza por el del CSV (o al revés).
function topgSameTitle(row, node) {
    const core = normTitle(row.name.replace(/\([^)]*\)/g, ' '));
    const root = topG.media[row.root];
    const cores = [core, root ? normTitle(root.t) : ''].filter(c => c.length >= 3);
    return topgTitles(node)
        .map(normTitle)
        .some(t => cores.some(c => t.startsWith(c) || (c.startsWith(t) && t.length >= c.length * 0.8)));
}

// Recorre las relaciones de todas las franquicias a la vez, nivel a nivel.
async function topgWalk(rows, status) {
    let frontier = rows.map(r => [r, r.root]);
    rows.forEach(r => (r.ids = [r.root]));
    for (let level = 0; level < 15 && frontier.length; level++) {
        const missing = [...new Set(frontier.map(([, id]) => id))].filter(id => !topgRelations[id] || !topG.media[id]);
        if (missing.length) await topgFetchMedia(missing, status);
        const next = [],
            leaves = [];
        for (const [r, id] of frontier) {
            for (const e of topgRelations[id] || []) {
                const n = e.node;
                if (!n || n.type !== 'ANIME' || r.ids.includes(n.id)) continue;
                const walk = TOPG_WALK.includes(e.relationType);
                if (!(walk || TOPG_LEAF.includes(e.relationType)) || !topgSameTitle(r, n)) continue;
                r.ids.push(n.id);
                // Las secuelas se siguen; los especiales solo hacen falta como ficha.
                if (walk) next.push([r, n.id]);
                else leaves.push(n.id);
            }
        }
        frontier = next;
        const need = [...new Set(leaves)].filter(id => !topG.media[id]);
        if (need.length) await topgFetchMedia(need, status);
        status(`Recorriendo temporadas y películas… (nivel ${level + 1})`);
    }
    rows.forEach(r => {
        r.ids = r.ids.filter(id => topG.media[id]);
        r.off = r.off || {};
        // «Mahoujin Guruguru (2017)»: lo anterior a ese año (otra versión) va desmarcado.
        const year = topgHint(r.name).year;
        if (year) r.ids.forEach(id => (topG.media[id].y || 9999) < year && (r.off[id] = true));
    });
    topgSplitShared(rows);
    rows.forEach(r => {
        if (!r.coverId || !r.ids.includes(r.coverId)) r.coverId = topgSummary(r).main[0]?.id || r.root;
    });
}

// Una temporada que sale en dos franquicias del top (p. ej. «Pokemon» y
// «Pokemon Best Wishes!») se queda en la más concreta (la de menos entradas)
// y en la otra va desmarcada.
function topgSplitShared(changed) {
    const owners = {};
    topG.rows.forEach(r => (r.ids || []).forEach(id => (owners[id] = owners[id] || []).push(r)));
    Object.entries(owners).forEach(([id, rows]) => {
        if (rows.length < 2 || !rows.some(r => changed.includes(r))) return;
        const keep = [...rows].sort((a, b) => (b.root === Number(id)) - (a.root === Number(id)) || a.ids.length - b.ids.length)[0];
        rows.filter(r => r !== keep).forEach(r => {
            r.off = r.off || {};
            r.off[id] = true;
        });
    });
}

// ¿Le falta la ficha? (tiene anime, pero no se llegaron a pedir sus
// temporadas: p. ej. AniList cortó a mitad de la detección).
const topgNoMedia = r => !!r.root && (!topG.media[r.root] || !(r.ids || []).length);

async function detectTopGlobal(onlyPending = true) {
    if (topgBusy) return;
    const search = topG.rows.filter(r => !onlyPending || r.status === 'pending' || !r.root);
    const walkOnly = topG.rows.filter(r => !search.includes(r) && topgNoMedia(r));
    if (!search.length && !walkOnly.length) return;
    topgBusy = true;
    const status = msg => {
        const el = document.getElementById('topgStatus');
        if (el) el.textContent = msg;
    };
    // Las fichas se piden según se encuentran (y se guarda y se pinta), así
    // lo hecho no se pierde aunque AniList corte después.
    const walk = async rows => {
        if (!rows.length) return;
        await topgWalk(rows, status);
        saveTopG();
        renderTopGlobal();
    };
    try {
        if (walkOnly.length) {
            status(`Pidiendo las fichas que faltan (${walkOnly.length})…`);
            await walk(walkOnly);
        }
        for (let i = 0; i < search.length; i += 10) {
            status(`Buscando en AniList… ${Math.min(i + 10, search.length)}/${search.length}`);
            const part = search.slice(i, i + 10);
            const results = await topgSearchBatch(
                part.map(r => r.name),
                status
            );
            part.forEach((r, k) => {
                const pick = topgPick(r.name, results[k]);
                r.root = pick ? pick.media.id : null;
                r.status = pick ? (pick.sure ? 'ok' : 'doubt') : 'notfound';
            });
        }
        saveTopG();
        status('Recorriendo temporadas y películas…');
        await walk(search.filter(r => r.status === 'ok'));
        let found = [];
        await topgSearchFallbacks(
            search.filter(r => r.status !== 'ok'),
            status,
            async r => {
                found.push(r);
                if (found.length >= 10) {
                    const now = found;
                    found = [];
                    await walk(now);
                }
            }
        );
        // Los que siguen dudosos se quedan con su mejor candidato (para revisar).
        await walk([...found, ...search.filter(r => r.root && r.status !== 'ok')]);
        const bad = topG.rows.filter(r => r.status !== 'ok').length;
        status(
            bad
                ? `Listo. ${bad} para revisar (sin encontrar o dudosos): búscalos a mano con «Cambiar».`
                : `Listo: los ${topG.rows.length} animes detectados.`
        );
    } catch (e) {
        saveTopG();
        status(`AniList no responde (${e.message}). Vuelve a intentarlo en un minuto con «Detectar los que faltan»: sigue donde se quedó.`);
    } finally {
        topgBusy = false;
        renderTopGlobal();
    }
    topgFillSongs(true, true);
}

// Búsqueda a mano para un puesto (por si se equivocó o no lo encontró).
async function topgManualSearch(i, query) {
    const row = topG.rows[i];
    const box = document.getElementById(`topg-search-${i}`);
    if (!row || !box || !String(query || '').trim()) return;
    box.innerHTML = '<p class="ranker-help ranker-help--small">Buscando…</p>';
    try {
        const [list] = await topgSearchBatch([String(query).trim()], () => {});
        box.innerHTML = list.length
            ? list
                  .map(
                      m =>
                          `<button type="button" class="chip-btn chip-btn--sm" onclick="topgSetRoot(${i}, ${Number(m.id)})">${esc(m.title.romaji || m.title.english)} · ${esc(m.format || '?')} ${m.seasonYear || m.startDate?.year || ''}</button>`
                  )
                  .join('')
            : '<p class="ranker-help ranker-help--small">Sin resultados.</p>';
    } catch (e) {
        box.innerHTML = '<p class="ranker-help ranker-help--small">AniList no responde; prueba en un minuto.</p>';
    }
}

async function topgSetRoot(i, id) {
    const row = topG.rows[i];
    if (!row) return;
    row.root = Number(id);
    row.status = 'ok';
    row.off = {};
    row.coverId = null;
    row.themes = null;
    row.theme = null;
    if ((row.songs || []).some(t => t.text === row.songText)) row.songText = '';
    row.songs = null;
    row.songsDone = false;
    row.songsMal = false;
    try {
        await topgWalk([row], () => {});
    } catch (e) {
        toast('AniList no responde; prueba en un minuto.', { type: 'error' });
    }
    saveTopG();
    renderTopGlobal();
    if (row.root) topgLoadSongs(i);
}

// --- Ficha: temporadas incluidas, episodios y estudios ---
function topgSummary(row) {
    const all = (row.ids || [])
        .map(id => topG.media[id])
        .filter(Boolean)
        .sort((a, b) => (a.y || 9999) - (b.y || 9999) || (a.mo || 13) - (b.mo || 13));
    const on = all.filter(m => !(row.off && row.off[m.id]));
    let main = on.filter(m => TOPG_MAIN_FORMATS.includes(m.f));
    if (!main.length) main = on.filter(m => m.f === 'ONA');
    if (!main.length) main = on.filter(m => m.id === row.root);
    if (!main.length) main = on.slice(0, 1);
    const extras = on.filter(m => !main.includes(m) && m.f !== 'MUSIC');
    const eps = main.reduce((s, m) => s + (m.ep || 0), 0);
    const unknown = main.some(m => !m.ep);
    const studios = [...new Set((main.some(m => m.std.length) ? main : on).flatMap(m => m.std))];
    return {
        all,
        main,
        extras,
        episodes: eps ? `${eps}${extras.length || unknown ? '+' : ''}` : '',
        studios: studios.join(', ')
    };
}

function topgToggleEntry(i, id, on) {
    const row = topG.rows[i];
    if (!row) return;
    row.off = row.off || {};
    if (on) delete row.off[id];
    else row.off[id] = true;
    saveTopG();
    renderTopGlobal();
}

function topgSetCover(i, id) {
    const row = topG.rows[i];
    if (!row) return;
    row.coverId = Number(id);
    row.coverOverride = '';
    saveTopG();
    renderTopGlobal();
}

async function topgSetCoverUrl(i, value) {
    const row = topG.rows[i];
    if (!row) return;
    const v = String(value || '').trim();
    if (v && !/^https?:\/\//i.test(v)) return toast('Pega una URL de imagen (https://…).', { type: 'error' });
    if (v && !(await loadPlantillaCover(v))) {
        return toast('No se pudo cargar esa imagen (puede que su web no lo permita). Prueba con otra URL.', { type: 'error' });
    }
    row.coverOverride = v;
    saveTopG();
    renderTopGlobal();
}

function topgCoverUrl(row) {
    return row.coverOverride || topG.media[row.coverId]?.c || topG.media[row.root]?.c || '';
}

// --- Opening: AnimeThemes (de todas sus temporadas) o YouTube ---
async function topgLoadThemes(i, silent = false) {
    const row = topG.rows[i];
    if (!row || !row.root || topgNoMedia(row)) return true;
    const { main, all } = topgSummary(row);
    const entries = [...main, ...all.filter(m => !main.includes(m) && ['MOVIE', 'OVA', 'ONA', 'SPECIAL'].includes(m.f))];
    const themes = [];
    for (const m of entries) {
        const list = await fetchThemesForAnilistId(m.id, 'OP');
        if (list === null) {
            if (!silent)
                toast('AnimeThemes no responde (su API está caída). Pega un enlace de YouTube para este puesto.', { type: 'error' });
            return false;
        }
        list.forEach(t => themes.push({ ...t, anilistId: m.id, entry: m.t }));
        await delay(300);
    }
    row.themes = themes;
    if (themes.length && !row.theme) topgPickTheme(i, 0, false, true);
    saveTopG();
    if (!silent) renderTopGlobal();
    return true;
}

async function topgLoadAllThemes() {
    if (topgBusy) return;
    topgBusy = true;
    const btn = document.getElementById('btn-topg-themes');
    const todo = topG.rows.map((r, i) => i).filter(i => topG.rows[i].root && !topG.rows[i].themes);
    let done = 0;
    try {
        for (const i of todo) {
            if (btn) btn.textContent = `Buscando openings… ${++done}/${todo.length}`;
            const ok = await topgLoadThemes(i, true);
            if (!ok) {
                toast('AnimeThemes no responde (su API está caída). Lo que falte, con enlaces de YouTube.', { type: 'error' });
                break;
            }
        }
    } finally {
        topgBusy = false;
        if (btn) btn.textContent = '🎵 Buscar openings en AnimeThemes';
        saveTopG();
        renderTopGlobal();
    }
}

function topgPickTheme(i, k, render = true, keepSong = false) {
    const row = topG.rows[i];
    const t = row && row.themes && row.themes[Number(k)];
    if (!t) return;
    row.theme = t;
    if (!keepSong || !row.songText) row.songText = t.song ? `"${t.song}"${t.artists ? ` by ${t.artists}` : ''}` : '';
    saveTopG();
    if (render) renderTopGlobal();
}

// --- Canción: openings de MyAnimeList (vía Jikan, su API pública sin clave) ---
let topgJikanGap = 1100; // ms entre peticiones: Jikan admite 3 por segundo y 60 por minuto
let topgJikanNext = 0;
const topgJikanCache = {}; // id de MAL → openings (solo en memoria)
let topgSongsBusy = false;

async function topgJikanTurn() {
    const now = Date.now();
    const at = Math.max(now, topgJikanNext);
    topgJikanNext = at + topgJikanGap;
    if (at > now) await delay(at - now);
}

// «1: "Gurenge (紅蓮華)" by LiSA (eps 1-19)» → { n: 1, song: 'Gurenge', artists: 'LiSA', eps: 'eps 1-19' }
function parseMalTheme(raw) {
    let t = String(raw || '').trim();
    const num = t.match(/^#?(\d+)\s*:\s*/);
    if (num) t = t.slice(num[0].length);
    let eps = '';
    for (let m; (m = t.match(/\s*\(((?:eps?|episodes?)\b[^)]*)\)\s*$/i));) {
        eps = eps || m[1];
        t = t.slice(0, m.index);
    }
    // Lo escrito en japonés entre paréntesis no cabe en la plantilla.
    const clean = x =>
        x
            .replace(/\s*\([^)]*[\u3000-\u9fff\uac00-\ud7af\uff00-\uffef][^)]*\)/g, '')
            .replace(/\s+/g, ' ')
            .trim();
    const m = t.match(/^"(.+)"\s+by\s+(.+)$/i);
    const song = clean(m ? m[1] : t.replace(/^"|"$/g, ''));
    const artists = m ? clean(m[2]) : '';
    if (!song) return null;
    return { n: num ? Number(num[1]) : null, song, artists, eps, text: `"${song}"${artists ? ` by ${artists}` : ''}` };
}

// null si Jikan no responde; [] si MyAnimeList no tiene openings de ese anime.
async function fetchMalOpenings(malId) {
    if (topgJikanCache[malId]) return topgJikanCache[malId];
    for (let tries = 0; tries < 4; tries++) {
        await topgJikanTurn();
        let res = null;
        try {
            res = await fetch(`https://api.jikan.moe/v4/anime/${Number(malId)}/themes`);
        } catch (e) {
            res = null;
        }
        if (res && res.ok) {
            const json = await res.json().catch(() => null);
            if (json) return (topgJikanCache[malId] = (json.data?.openings || []).map(parseMalTheme).filter(Boolean));
        }
        if (res && res.status === 404) return (topgJikanCache[malId] = []);
        await delay(res && res.status === 429 ? 3000 : 1000 * (tries + 1));
    }
    return null;
}

// Lo guardado antes de pedir idMal a AniList no lo tiene: se pide aparte.
async function topgEnsureMal(ids) {
    const miss = ids.filter(id => topG.media[id] && topG.media[id].mal === undefined);
    for (let k = 0; k < miss.length; k += 50) {
        const data = await topgGql(
            'query ($ids: [Int]) { Page(perPage: 50) { media(id_in: $ids) { id idMal } } }',
            { ids: miss.slice(k, k + 50) },
            () => {}
        );
        (data?.Page?.media || []).forEach(m => topG.media[m.id] && (topG.media[m.id].mal = m.idMal || null));
    }
}

// --- Canciones de Anison Charts (un archivo por temporada, con CORS y sin
// clave): la fuente principal, no depende de AnimeThemes ni de Jikan. ---
const TOPG_SEASONS = ['WINTER', 'SPRING', 'SUMMER', 'FALL'];
const topgAnisonCache = {}; // 'spring-2016' → JSON de la temporada ({} si no existe)

// Temporada de emisión de una entrada («spring-2016»); sin temporada, por el mes.
function topgSeasonKey(m, shift = 0) {
    const year = m.sy || m.y;
    if (!year) return null;
    let idx = TOPG_SEASONS.indexOf(m.s);
    if (idx < 0 && m.mo) idx = Math.floor((m.mo - 1) / 3);
    if (idx < 0) return null;
    idx += shift;
    return `${TOPG_SEASONS[((idx % 4) + 4) % 4].toLowerCase()}-${year + Math.floor(idx / 4)}`;
}

// null si Anison Charts no responde (no se guarda: se reintenta luego).
async function fetchAnisonSeasonFile(key) {
    if (topgAnisonCache[key]) return topgAnisonCache[key];
    let res;
    try {
        res = await fetch(`${ANISON_DATA}/${key}.json`);
    } catch (e) {
        return null;
    }
    if (res.status === 404) return (topgAnisonCache[key] = {});
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    return json ? (topgAnisonCache[key] = json) : null;
}

// ¿La fila de Anison Charts es esta entrada? Título igual (sin signos) o casi.
function topgAnisonSame(title, m) {
    const t = topgSquash(title);
    const mine = [m.t, m.te].filter(Boolean);
    if (mine.some(x => topgSquash(x) === t)) return true;
    return mine.some(x => titleSimilarity(normTitle(x), normTitle(title)) >= 0.92);
}

// Openings de una entrada en un archivo de temporada (las películas, todos
// sus temas: no suelen tener «opening»).
function topgAnisonSongs(json, m) {
    const rows = ['newAnime', 'ongoingAnime', 'specialSongs', 'movieSongs'].flatMap(k => (Array.isArray(json?.[k]) ? json[k] : []));
    const kinds = m.f === 'MOVIE' ? ['OP', 'ED', 'IN'] : ['OP'];
    return rows
        .filter(r => Array.isArray(r) && r[0] && r[3] && kinds.includes(String(r[2]).toUpperCase()) && topgAnisonSame(r[0], m))
        .map(r => {
            const seq = parseInt(Array.isArray(r[1]) ? r[1][0] : r[1], 10) || null;
            const song = String(r[3]).trim();
            const artists = String(r[4] || '').trim();
            return {
                kind: String(r[2]).toUpperCase(),
                n: seq,
                song,
                artists,
                eps: '',
                text: `"${song}"${artists ? ` by ${artists}` : ''}`
            };
        });
}

// Las entradas de la franquicia cuyas canciones interesan (en orden).
function topgSongEntries(row) {
    const { main, all } = topgSummary(row);
    return [...main, ...all.filter(m => !main.includes(m) && ['MOVIE', 'OVA', 'ONA', 'SPECIAL'].includes(m.f))];
}

const topgSongKey = t => `${t.entry}|${normSong(t.song)}`;

function topgAddSongs(row, list) {
    const seen = new Set((row.songs || []).map(topgSongKey));
    row.songs = row.songs || [];
    list.forEach(t => {
        if (seen.has(topgSongKey(t))) return;
        seen.add(topgSongKey(t));
        row.songs.push(t);
    });
    // Por temporada (en el orden de la franquicia) y por número de opening.
    const order = topgSongEntries(row).map(m => m.t);
    const pos = t => (order.indexOf(t.entry) + 1 || 999) * 1000 + (t.kind === 'OP' ? 0 : 500) + (t.n || 99);
    row.songs.sort((x, y) => pos(x) - pos(y));
}

// Canciones de todas las temporadas, películas y OVAs desde Anison Charts.
// false si Anison Charts no responde.
async function topgLoadAnison(row) {
    let ok = true;
    const found = [];
    for (const m of topgSongEntries(row)) {
        // Las series largas siguen saliendo como «en emisión» la temporada siguiente (su OP2…).
        const keys = [topgSeasonKey(m), ...(m.f.startsWith('TV') && (!m.ep || m.ep > 14) ? [topgSeasonKey(m, 1)] : [])];
        for (const key of keys.filter(Boolean)) {
            const json = await fetchAnisonSeasonFile(key);
            if (json === null) {
                ok = false;
                continue;
            }
            topgAnisonSongs(json, m).forEach(t => found.push({ ...t, entry: m.t, src: 'anison' }));
        }
    }
    topgAddSongs(row, found);
    return ok;
}

// Openings de MyAnimeList (Jikan) de todas sus temporadas: un extra, una
// petición por temporada. false si Jikan o AniList no responden.
async function topgLoadMal(row) {
    const entries = topgSongEntries(row);
    try {
        await topgEnsureMal(entries.map(m => m.id));
    } catch (e) {
        return false;
    }
    const found = [];
    for (const m of entries) {
        if (!m.mal) continue;
        const list = await fetchMalOpenings(m.mal);
        if (list === null) return false;
        list.forEach(t => found.push({ ...t, kind: 'OP', entry: m.t, src: 'mal' }));
    }
    topgAddSongs(row, found);
    row.songsMal = true;
    return true;
}

// Lista de canciones de un puesto. withMal: añade también las de MyAnimeList
// (si Anison Charts no tiene ninguna, se prueba sola). Si la canción está
// vacía, se pone el primer opening.
async function topgLoadSongs(i, withMal = false, silent = false) {
    const row = topG.rows[i];
    if (!row || !row.root) return true;
    const btn = document.querySelector(`#topg-songs-${i} button`);
    if (btn && !silent) btn.textContent = 'Buscando…';
    if (topgNoMedia(row)) {
        // Le falta la ficha (AniList cortó al detectar): se pide ahora.
        try {
            await topgWalk([row], () => {});
        } catch (e) {
            if (!silent) {
                toast('AniList no responde; prueba en un minuto.', { type: 'error' });
                renderTopGlobal();
            }
            return false;
        }
    }
    row.songs = row.songs || [];
    const anisonOk = await topgLoadAnison(row);
    let malOk = true;
    if (withMal || (!row.songs.length && !topgJikanDown)) {
        malOk = await topgLoadMal(row);
        if (!malOk) topgJikanDown = !withMal;
    }
    row.songsDone = true;
    if (!row.songText && row.songs.length) row.songText = row.songs[0].text;
    saveTopG();
    if (!silent) {
        if (!anisonOk && !row.songs.length)
            toast('Anison Charts no responde; prueba en un minuto o escribe la canción.', { type: 'error' });
        else if (withMal && !malOk) toast('MyAnimeList (Jikan) no responde ahora mismo; prueba más tarde.', { type: 'error' });
        renderTopGlobal();
    }
    return anisonOk;
}

// Rellena la lista de canciones de todos los puestos que aún no la tienen.
let topgJikanDown = false; // Jikan falló en esta tanda: no se insiste en cada puesto
async function topgFillSongs(auto = false, afterDetect = false) {
    if (topgSongsBusy || topgBusy) return;
    // Sin ficha no se saben sus temporadas: primero se piden (la detección
    // vuelve a llamar aquí al terminar).
    if (!afterDetect && topG.rows.some(r => r.status === 'pending' || topgNoMedia(r))) return detectTopGlobal(true);
    const todo = topG.rows.map((r, i) => i).filter(i => topG.rows[i].root && !topgNoMedia(topG.rows[i]) && !topG.rows[i].songsDone);
    if (!todo.length) return;
    topgSongsBusy = true;
    topgJikanDown = false;
    const btn = document.getElementById('btn-topg-songs');
    const quiet = () => !document.getElementById('topgList')?.contains(document.activeElement);
    let done = 0,
        failed = 0;
    try {
        for (const i of todo) {
            if (btn) btn.textContent = `Rellenando canciones… ${++done}/${todo.length}`;
            if (!(await topgLoadSongs(i, false, true))) failed++;
            if (done % 10 === 0 && quiet()) renderTopGlobal();
        }
        if (failed)
            toast(`Anison Charts no respondió para ${failed} puestos: vuelve a pulsar «Rellenar canciones» luego.`, { type: 'error' });
    } finally {
        topgSongsBusy = false;
        if (btn) btn.textContent = '🎤 Rellenar canciones';
        saveTopG();
        if (quiet() || !auto) renderTopGlobal();
    }
}

function topgPickSong(i, k) {
    const row = topG.rows[i];
    if (!row) return;
    if (k === '') {
        // «Escrita a mano»: se vacía y se pone el cursor en el campo.
        row.songText = '';
        saveTopG();
        renderTopGlobal();
        document.querySelector(`#topg-song-text-${i}`)?.focus();
        return;
    }
    const t = row.songs && row.songs[Number(k)];
    if (!t) return;
    row.songText = t.text;
    // El opening de AnimeThemes sigue a la canción elegida (si está cargado).
    if (row.themes) row.theme = topgChosenOpening(row).theme;
    saveTopG();
    renderTopGlobal();
}

function topgSetField(i, field, value) {
    const row = topG.rows[i];
    if (!row) return;
    const v = String(value || '').trim();
    if (field === 'videoLink' && v && !youtubeLink(v)) {
        return toast('Pega un enlace de YouTube (youtube.com/watch?… o youtu.be/…).', { type: 'error' });
    }
    row[field] = v;
    saveTopG();
    renderTopGlobal();
}

// --- Plantillas ---
function topgPlantillaRow(row) {
    const s = topgSummary(row);
    return {
        pos: row.pos,
        anime: row.name,
        song: row.songText || '',
        studio: s.studios,
        episodes: s.episodes,
        cover: topgCoverUrl(row),
        coverOverride: ''
    };
}

// Versión inicial (topG.noChanges): plantilla sin el cuadro del cambio de puesto
// y sin nada escrito en su lugar (ni la temporada de la vista Plantillas).
async function topgDraw(canvas, row, scale = 1) {
    const opts = topG.noChanges ? { template: 'general-sin-cambios', noSeason: true } : { template: 'general', badge: topgChange(row) };
    return drawPlantilla(canvas, topgPlantillaRow(row), scale, opts);
}

async function topgPreview(i) {
    const row = topG.rows[i];
    const box = document.getElementById(`topg-preview-${i}`);
    if (!row || !box) return;
    if (box.firstChild) {
        box.innerHTML = '';
        return;
    }
    const canvas = document.createElement('canvas');
    canvas.className = 'plantilla-canvas';
    box.appendChild(canvas);
    await topgDraw(canvas, row, 0.5);
}

const topgPad = () => Math.max(3, String(Math.max(0, ...topG.rows.map(r => r.pos))).length);
const topgPrefix = row => String(row.pos).padStart(topgPad(), '0');
const topgPngName = row => `${topgPrefix(row)} - ${safeFileName(row.name)}.png`;
const topgFolder = () => safeFileName(`Top global ${topG.year}`);

// Cabecera de sección: fondo negro con «TOP 200» y el rango de puestos.
async function topgHeaderBlob(sec) {
    const canvas = document.createElement('canvas');
    canvas.width = PLANTILLA_W;
    canvas.height = PLANTILLA_H;
    const ctx = canvas.getContext('2d');
    await plantillaFontsReady();
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, PLANTILLA_W, PLANTILLA_H);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = plantillaFont(700, 220);
    ctx.fillText(sec.label, PLANTILLA_W / 2, PLANTILLA_H / 2 - 50);
    ctx.fillStyle = '#ff2d55';
    ctx.fillRect(PLANTILLA_W / 2 - 260, PLANTILLA_H / 2 + 80, 520, 8);
    ctx.fillStyle = '#bbbbbb';
    ctx.font = plantillaFont(600, 56);
    ctx.fillText(`#${sec.from} – #${sec.to}`, PLANTILLA_W / 2, PLANTILLA_H / 2 + 170);
    return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('toBlob'))), 'image/png'));
}

// --- Vídeos: el mismo script de dos fases del ranker ---
// El opening que se baja es el de la canción elegida en el puesto. El de
// AnimeThemes solo vale si es esa canción (o si no hay canción); si no, se
// busca el de AnimeThemes que coincida y, si no está cargado, el script lo
// busca en su web con la temporada, el número y el título de esa canción.
function topgChosenOpening(row) {
    const songText = String(row.songText || '').trim();
    const picked = songText ? (row.songs || []).find(t => t.text === songText) || null : null;
    const parsed = !picked && songText ? parseMalTheme(songText) : null;
    const title = picked ? picked.song : parsed ? parsed.song : '';
    const media = picked ? topgSummary(row).all.find(m => m.t === picked.entry) || null : null;
    if (!title) return { theme: row.theme || null, song: row.theme ? row.theme.song : '', media };
    const themes = row.themes || (row.theme ? [row.theme] : []);
    const sameEntry = media ? themes.filter(t => t.anilistId === media.id) : [];
    const theme = matchTheme(sameEntry, title) || matchTheme(themes, title);
    if (theme) return { theme, song: title, media };
    return { theme: null, song: title, media, slug: picked ? `${picked.kind || 'OP'}${picked.n || 1}` : 'OP1' };
}

function topgDownloadList() {
    const width = topgPad();
    return topG.rows
        .filter(r => r.pos <= topgCount())
        .map(r => {
            const chosen = topgChosenOpening(r);
            const t = chosen.theme;
            const s = topgSummary(r);
            const first = chosen.media || s.main[0] || topG.media[r.root] || null;
            const slug = t ? t.slug : chosen.slug || 'OP1';
            const parts = [String(r.pos).padStart(width, '0'), r.name, slug, chosen.song].filter(Boolean);
            const base = safeFileName(parts.join(' - '));
            const prefix = String(r.pos).padStart(width, '0');
            const item = {
                label: r.name,
                anime: r.name,
                song: t ? t.song : chosen.song,
                slug,
                anilistId: t ? t.anilistId : first ? first.id : null,
                atTitle: first ? first.t : r.name,
                atSeason: first && first.sy && first.s ? `${first.sy}/${first.s.toLowerCase()}` : ''
            };
            const link = youtubeLink(r.videoLink);
            if (link) return { pos: r.pos, item, source: 'youtube', url: link, base, prefix, file: `${base}.mp4` };
            const url = t && (t.download || t.video);
            if (url) {
                const m = String(url).match(/\.(webm|mp4)(?:$|\?)/i);
                return { pos: r.pos, item, source: 'animethemes', url, base, prefix, file: `${base}.${m ? m[1].toLowerCase() : 'webm'}` };
            }
            return { pos: r.pos, item, source: 'buscar', url: '', base, prefix, file: `${base}.webm` };
        });
}

function downloadTopgVideoScript(kind) {
    if (!topG.rows.length) return;
    const names = { cmd: 'descargar-videos-top.bat', ps1: 'descargar-videos-top.ps1', sh: 'descargar-videos-top.sh' };
    const body = buildVideoScript(kind, { list: topgDownloadList(), folder: topgFolder(), seasons: [] });
    downloadBlob(new Blob([(kind === 'ps1' ? '\uFEFF' : '') + body], { type: 'text/plain;charset=utf-8' }), names[kind]);
}

// --- Montaje ---
function topgCount() {
    const max = Math.max(0, ...topG.rows.map(r => r.pos));
    return Math.max(1, Math.min(parseInt(topG.count, 10) || max, max));
}

function topgSeconds() {
    return Math.max(3, Math.min(60, parseFloat(topG.seconds) || TOPG_SECONDS));
}

function setTopgOption(field, value) {
    topG[field] = value === '' ? '' : Number(value);
    saveTopG();
    renderTopGlobal();
}

function setTopgNoChanges(on) {
    topG.noChanges = !!on;
    saveTopG();
    renderTopGlobal();
}

function topgSectionsFor(count) {
    return TOPG_SECTIONS.filter(s => s.to <= count).map(s => ({ ...s, from: Math.min(s.from, count) }));
}

// Monta del último puesto al 1, por secciones con su cabecera. Para que
// FFmpeg no tenga 400 entradas a la vez, cada sección se monta en bloques de
// 10 puestos que comparten el último: se cortan a mitad de ese puesto, donde
// solo se ve él, y se pegan sin que se note.
const TOPG_MONTAJE_PS1 = String.raw`# OTAKU HUB: monta el vídeo del Top global con FFmpeg.
# Va en la carpeta de los vídeos ("001 - ....webm"), con la carpeta "plantillas",
# intro.mp4 y outro.mp4. Cabeceras: plantillas/cabecera-top200.png… o, si
# prefieres las tuyas, pon junto a este archivo cabecera-top200.mp4 (o .png).
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
$Inv = [Globalization.CultureInfo]::InvariantCulture
$Dir = if ($env:OTAKU_SCRIPT) { Split-Path -Parent $env:OTAKU_SCRIPT } elseif ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }
$Salida = Join-Path $Dir __TITULO__
$Segundos = __SEGUNDOS__
$Secciones = @(__SECCIONES__)
$Inicios = @{ __INICIOS__ }
$T = 0.6; $TX = 0.8; $Cabecera = 3; $Bloque = 10

function Say($m) { [Console]::Out.WriteLine($m); [Console]::Out.Flush() }
function Fin($msg) { Say ''; Say $msg; if (-not $env:OTAKU_NO_PAUSE) { Read-Host 'Pulsa Intro para cerrar' | Out-Null }; exit }
function Num($x) { ([double]$x).ToString('0.###', $Inv) }
function FF {
    & ffmpeg -nostdin -hide_banner -v error -y @args
    if ($LASTEXITCODE -ne 0) { throw 'FFmpeg ha fallado (mira el mensaje de arriba).' }
}
function Dur($f) { [double]::Parse((& ffprobe -v error -show_entries format=duration -of csv=p=0 $f), $Inv) }
function Buscar($carpeta, $pos, $exts) {
    if (-not (Test-Path -LiteralPath $carpeta)) { return $null }
    Get-ChildItem -LiteralPath $carpeta -File |
        Where-Object { $_.Name -match ('^0*' + $pos + ' - ') -and ($exts -contains $_.Extension.ToLower()) -and $_.Name -notmatch '\.(f\d+|temp)\.' } |
        Select-Object -First 1
}
function MejorInicio($f, $dur) {
    if ($dur -lt 20 + $Segundos + $T) { return [math]::Max(0.0, $dur - $Segundos - $T) }
    $lines = & ffmpeg -nostdin -v error -i $f -vn -af 'aresample=8000,asetnsamples=4000,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-' -f null -
    $e = New-Object System.Collections.Generic.List[double]
    foreach ($l in $lines) {
        if ($l -match 'RMS_level=(.+)$') {
            $db = 0.0
            if (-not [double]::TryParse($Matches[1].Trim(), [Globalization.NumberStyles]::Float, $Inv, [ref]$db)) { $db = -90 }
            $e.Add([math]::Pow(10, [math]::Max($db, -90.0) / 10))
        }
    }
    $w = [int]($Segundos * 2); $best = -1; $bs = 20
    for ($s = 40; ($s + $w) -le $e.Count -and ($s / 2 + $Segundos + $T) -le $dur; $s++) {
        $sum = 0.0
        for ($k = 0; $k -lt $w; $k++) { $sum += $e[$s + $k] }
        if ($sum -gt $best) { $best = $sum; $bs = $s / 2 }
    }
    return $bs
}
$Enc = @('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '2')

# Varios puestos seguidos (vídeo deslizándose, plantilla fundiéndose) en un archivo.
function Bloque($items, $out) {
    $n = $items.Count
    $len = Num ($Segundos + $T)
    $inputs = @()
    foreach ($it in $items) { $inputs += @('-i', $it.Clip) }
    foreach ($it in $items) { $inputs += @('-loop', '1', '-framerate', '30', '-t', $len, '-i', $it.Png) }
    $fc = ''
    for ($k = 0; $k -lt $n; $k++) { $fc += '[' + ($n + $k) + ':v]format=rgba,setsar=1[tp' + $k + '];' }
    $pv = '0:v'; $pa = '0:a'; $pt = 'tp0'
    for ($k = 1; $k -lt $n; $k++) {
        $off = Num ($k * $Segundos)
        $fc += '[' + $pv + '][' + $k + ':v]xfade=transition=smoothleft:duration=' + (Num $T) + ':offset=' + $off + '[v' + $k + '];'
        $fc += '[' + $pa + '][' + $k + ':a]acrossfade=d=' + (Num $T) + ':c1=tri:c2=tri[a' + $k + '];'
        $fc += '[' + $pt + '][tp' + $k + ']xfade=transition=fade:duration=' + (Num $T) + ':offset=' + $off + '[tt' + $k + '];'
        $pv = 'v' + $k; $pa = 'a' + $k; $pt = 'tt' + $k
    }
    $fc += '[' + $pv + '][' + $pt + ']overlay=0:0:format=auto,format=yuv420p[vout];[' + $pa + ']anull[aout]'
    FF @inputs -filter_complex $fc -map '[vout]' -map '[aout]' @Enc $out
}

if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
    Say 'Falta FFmpeg. Instálalo una sola vez: abre PowerShell y escribe'
    Say '    winget install --id Gyan.FFmpeg'
    Fin 'Después cierra esta ventana y vuelve a ejecutar el script.'
}
foreach ($x in 'intro.mp4', 'outro.mp4') {
    if (-not (Test-Path -LiteralPath (Join-Path $Dir $x))) { Fin ('Falta ' + $x + ' junto a este script.') }
}
$Tmp = Join-Path ([IO.Path]::GetTempPath()) ('otaku-top-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $Tmp | Out-Null
$mensaje = ''
try {
    $partes = @((Join-Path $Tmp 'intro.mkv'))
    Say 'Preparando la intro...'
    FF -i (Join-Path $Dir 'intro.mp4') -vf 'fps=30,format=yuv420p' -af 'loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000' @Enc (Join-Path $Tmp 'intro.mkv')
    $L = $T + 0.5   # punto de corte entre bloques (dentro del puesto compartido)
    foreach ($sec in $Secciones) {
        Say ('== ' + $sec.Nombre + ' ==')
        # Cabecera: la tuya (vídeo o imagen junto al script) o la de la app.
        $hdr = Join-Path $Tmp ($sec.Id + '.mkv')
        $suya = $null
        foreach ($ext in '.mp4', '.mov', '.mkv', '.webm') { $f = Join-Path $Dir ('cabecera-' + $sec.Id + $ext); if (Test-Path -LiteralPath $f) { $suya = $f; break } }
        if ($suya) {
            $tieneAudio = (& ffprobe -v error -select_streams a -show_entries stream=index -of csv=p=0 $suya)
            if ($tieneAudio) {
                FF -i $suya -vf 'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,fps=30,setsar=1,format=yuv420p' -af 'loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000' @Enc $hdr
            } else {
                FF -i $suya -f lavfi -i 'anullsrc=r=48000:cl=stereo' -shortest -vf 'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,fps=30,setsar=1,format=yuv420p' -map 0:v -map 1:a @Enc $hdr
            }
        } else {
            $png = Join-Path $Dir ('cabecera-' + $sec.Id + '.png')
            if (-not (Test-Path -LiteralPath $png)) { $png = Join-Path (Join-Path $Dir 'plantillas') ('cabecera-' + $sec.Id + '.png') }
            if (Test-Path -LiteralPath $png) {
                FF -loop 1 -framerate 30 -t $Cabecera -i $png -f lavfi -t $Cabecera -i 'anullsrc=r=48000:cl=stereo' -vf 'scale=1920:1080,setsar=1,format=yuv420p' -map 0:v -map 1:a @Enc $hdr
            } else { $hdr = $null }
        }
        # Puestos de la sección.
        $items = @()
        for ($p = $sec.Desde; $p -ge $sec.Hasta; $p--) {
            $vid = Buscar $Dir $p @('.webm', '.mp4', '.mkv')
            $png = Buscar (Join-Path $Dir 'plantillas') $p @('.png')
            if (-not $vid) { Say ('Aviso: falta el vídeo del puesto ' + $p + ' (se salta).'); continue }
            if (-not $png) { Say ('Aviso: falta la plantilla del puesto ' + $p + ' (se salta).'); continue }
            $dur = Dur $vid.FullName
            if ($Inicios.ContainsKey($p)) { $ini = [double]$Inicios[$p] } else { $ini = MejorInicio $vid.FullName $dur }
            Say ('Puesto ' + $p + ' desde el segundo ' + (Num $ini))
            $clip = Join-Path $Tmp ('p' + $p + '.mkv')
            $len = Num ($Segundos + $T)
            FF -ss (Num $ini) -t $len -i $vid.FullName -filter_complex '[0:v]scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,fps=30,setsar=1,format=yuv420p[o];[0:a]aresample=48000,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,afade=t=in:d=0.25[a]' -map '[o]' -map '[a]' -t $len @Enc $clip
            $items += [pscustomobject]@{ Pos = $p; Clip = $clip; Png = $png.FullName }
        }
        if ($hdr) { $partes += $hdr }
        if ($items.Count -eq 0) { continue }
        # Bloques de hasta 10 que comparten el último puesto.
        $bloques = @(); $i = 0
        $total = [math]::Max(1, [math]::Ceiling(($items.Count - 1) / $Bloque))
        do {
            $fin = [math]::Min($i + $Bloque, $items.Count - 1)
            Say ('Juntando los puestos del ' + $sec.Nombre + ': bloque ' + ($bloques.Count + 1) + ' de ' + $total + ' (puestos ' + $items[$i].Pos + ' a ' + $items[$fin].Pos + ')... puede tardar unos minutos')
            $out = Join-Path $Tmp ($sec.Id + '-b' + $bloques.Count + '.mkv')
            Bloque @($items[$i..$fin]) $out
            $bloques += [pscustomobject]@{ File = $out; Count = ($fin - $i + 1) }
            $i = $fin
        } while ($i -lt $items.Count - 1)
        $secOut = Join-Path $Tmp ($sec.Id + '-puestos.mkv')
        if ($bloques.Count -eq 1) {
            Move-Item -LiteralPath $bloques[0].File -Destination $secOut
        } else {
            $inputs = @(); $fc = ''; $cat = ''
            for ($b = 0; $b -lt $bloques.Count; $b++) {
                $inputs += @('-i', $bloques[$b].File)
                $ini = if ($b -eq 0) { 0 } else { $L }
                $tr = 'trim=start=' + (Num $ini); $atr = 'atrim=start=' + (Num $ini)
                if ($b -lt $bloques.Count - 1) {
                    $fin = ($bloques[$b].Count - 1) * $Segundos + $L
                    $tr += ':end=' + (Num $fin); $atr += ':end=' + (Num $fin)
                }
                $fc += '[' + $b + ':v]' + $tr + ',setpts=PTS-STARTPTS[v' + $b + '];[' + $b + ':a]' + $atr + ',asetpts=PTS-STARTPTS[a' + $b + '];'
                $cat += '[v' + $b + '][a' + $b + ']'
            }
            $fc += $cat + 'concat=n=' + $bloques.Count + ':v=1:a=1[v][a]'
            Say ('Uniendo los bloques del ' + $sec.Nombre + '...')
            FF @inputs -filter_complex $fc -map '[v]' -map '[a]' @Enc $secOut
        }
        $partes += $secOut
        Say ($sec.Nombre + ' listo.')
    }
    Say 'Preparando el outro...'
    FF -i (Join-Path $Dir 'outro.mp4') -vf 'fps=30,format=yuv420p' -af 'loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000' @Enc (Join-Path $Tmp 'outro.mkv')
    $partes += (Join-Path $Tmp 'outro.mkv')
    Say 'Uniendo intro, cabeceras, puestos y outro: es lo más largo (puede tardar bastante). No cierres la ventana hasta que ponga «Listo».'
    $inputs = @(); $fc = ''; $pv = '0:v'; $pa = '0:a'; $acc = 0.0
    for ($k = 0; $k -lt $partes.Count; $k++) { $inputs += @('-i', $partes[$k]) }
    for ($k = 1; $k -lt $partes.Count; $k++) {
        $acc += (Dur $partes[$k - 1]) - $TX
        $fc += '[' + $pv + '][' + $k + ':v]xfade=transition=fade:duration=' + (Num $TX) + ':offset=' + (Num $acc) + '[x' + $k + '];'
        $fc += '[' + $pa + '][' + $k + ':a]acrossfade=d=' + (Num $TX) + '[y' + $k + '];'
        $pv = 'x' + $k; $pa = 'y' + $k
    }
    $fc += '[' + $pv + ']format=yuv420p[v];[' + $pa + ']anull[a]'
    FF @inputs -filter_complex $fc -map '[v]' -map '[a]' '-c:v' libx264 -preset medium -crf 19 -pix_fmt yuv420p '-c:a' aac '-b:a' 192k -ar 48000 -movflags +faststart $Salida
    $mensaje = 'Listo: ' + $Salida
} catch {
    $mensaje = 'No se pudo montar el vídeo: ' + $_.Exception.Message
} finally {
    Remove-Item -LiteralPath $Tmp -Recurse -Force -ErrorAction SilentlyContinue
}
Fin $mensaje
`;

function buildTopgMontajeScript(kind = 'cmd') {
    const count = topgCount();
    const q = t => `'${String(t).replace(/'/g, "''")}'`;
    const secs = topgSectionsFor(count)
        .map(s => `@{ Id = ${q(s.id)}; Nombre = ${q(s.label)}; Desde = ${s.from}; Hasta = ${s.to} }`)
        .join(', ');
    const starts = topG.rows
        .map(r => [r.pos, parseFloat(String(r.start || '').replace(',', '.'))])
        .filter(([p, s]) => p <= count && Number.isFinite(s) && s >= 0)
        .map(([p, s]) => `${p} = ${Math.round(s * 10) / 10}`)
        .join('; ');
    const body = TOPG_MONTAJE_PS1.replace('__TITULO__', () => q(`Top global ${topG.year}.mp4`))
        .replace('__SEGUNDOS__', String(topgSeconds()))
        .replace('__SECCIONES__', () => secs)
        .replace('__INICIOS__', () => starts)
        .split('\n');
    return (kind === 'cmd' ? [...CMD_LAUNCHER, ...body] : body).join('\r\n');
}

async function prepararTopgMontaje() {
    if (!topG.rows.length) return;
    const count = topgCount();
    const rows = topG.rows.filter(r => r.pos <= count);
    let dir = null;
    if (typeof window.showDirectoryPicker === 'function') {
        try {
            dir = await window.showDirectoryPicker({ id: 'otaku-hub-top-global', mode: 'readwrite', startIn: 'desktop' });
        } catch (e) {
            if (e && e.name === 'AbortError') return;
            dir = null;
        }
    }
    const btn = document.getElementById('btn-topg-montaje');
    const label = btn ? btn.textContent : '';
    if (btn) btn.disabled = true;
    try {
        const enc = new TextEncoder();
        const files = [];
        for (let i = 0; i < rows.length; i++) {
            if (btn) btn.textContent = `Plantilla ${i + 1}/${rows.length}… ⏳`;
            const canvas = await topgDraw(document.createElement('canvas'), rows[i], 1);
            const blob = await new Promise((res, rej) => canvas.toBlob(b => (b ? res(b) : rej(new Error('toBlob'))), 'image/png'));
            files.push({ name: `plantillas/${topgPngName(rows[i])}`, data: new Uint8Array(await blob.arrayBuffer()) });
        }
        for (const sec of topgSectionsFor(count)) {
            files.push({
                name: `plantillas/cabecera-${sec.id}.png`,
                data: new Uint8Array(await (await topgHeaderBlob(sec)).arrayBuffer())
            });
        }
        if (btn) btn.textContent = 'Intro y outro… ⏳';
        const [intro, outro] = await Promise.all([fetchBytes(MONTAJE_ASSETS.intro), fetchBytes(MONTAJE_ASSETS.outro)]);
        files.push({ name: 'intro.mp4', data: intro }, { name: 'outro.mp4', data: outro });
        files.push({ name: 'montar-video-top.bat', data: enc.encode(buildTopgMontajeScript('cmd')) });
        if (dir) {
            const sub = await dir.getDirectoryHandle('plantillas', { create: true });
            for (const f of files) {
                const [folder, name] = f.name.includes('/') ? [sub, f.name.split('/')[1]] : [dir, f.name];
                const handle = await folder.getFileHandle(name, { create: true });
                const w = await handle.createWritable();
                await w.write(f.data);
                await w.close();
            }
            toast(`Montaje preparado en "${dir.name}". Ahora abre montar-video-top.bat con doble clic.`, { type: 'success' });
        } else {
            downloadBlob(makeZip(files), `${topgFolder()} - montaje.zip`);
            toast('Descomprime el ZIP dentro de la carpeta de los vídeos y abre montar-video-top.bat.', { type: 'success' });
        }
    } catch (e) {
        toast(`No se pudo preparar el montaje. ${e.message || ''}`.trim(), { type: 'error' });
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = label;
        }
    }
}

// --- Vista ---
function setTopgView(field, value) {
    topG[field] = value;
    saveTopG();
    renderTopGlobal();
}

function topgRowHTML(row, i) {
    const c = topgChange(row);
    const s = topgSummary(row);
    const root = topG.media[row.root];
    const flag =
        row.status === 'notfound'
            ? '<span class="topg-flag topg-flag--bad">Sin encontrar</span>'
            : row.status === 'doubt'
              ? '<span class="topg-flag">¿Es este?</span>'
              : row.status === 'pending'
                ? '<span class="topg-flag">Pendiente</span>'
                : '';
    const covers = s.all
        .filter(m => m.c)
        .map(
            m =>
                `<button type="button" class="topg-cover${!row.coverOverride && row.coverId === m.id ? ' is-on' : ''}" title="${esc(m.t)} (${esc(m.f)} ${m.y || ''})" aria-label="Portada de ${esc(m.t)}" onclick="topgSetCover(${i}, ${m.id})"><img src="${esc(m.c)}" alt="" loading="lazy"></button>`
        )
        .join('');
    const entries = s.all
        .map(
            m =>
                `<label class="topg-entry"><input type="checkbox" ${row.off && row.off[m.id] ? '' : 'checked'} onchange="topgToggleEntry(${i}, ${m.id}, this.checked)"> ${s.main.includes(m) ? '<strong>' : ''}${esc(m.t)}${s.main.includes(m) ? '</strong>' : ''} <small>· ${esc(m.f || '?')} ${m.y || ''} · ${m.ep || '?'} ep.</small></label>`
        )
        .join('');
    const themes = row.themes
        ? row.themes.length
            ? `<select onchange="topgPickTheme(${i}, this.value)" aria-label="Opening del puesto ${row.pos}">${row.themes
                  .map(
                      (t, k) =>
                          `<option value="${k}" ${row.theme && row.theme.anilistId === t.anilistId && row.theme.slug === t.slug ? 'selected' : ''}>${esc(t.entry)} · ${esc(t.slug)} · ${esc(t.song || '?')}</option>`
                  )
                  .join(
                      ''
                  )}</select>${row.theme && row.theme.video ? ` <button type="button" class="chip-btn accent-magenta chip-btn--sm" onclick="toggleOpening(this, ${jsArg(row.theme.video)})">▶ Escuchar</button>` : ''}`
            : '<span class="ranker-help ranker-help--small">AnimeThemes no tiene openings de este anime: usa un enlace de YouTube.</span>'
        : `<button type="button" class="chip-btn accent-cyan chip-btn--sm" onclick="topgLoadThemes(${i})">🎵 Openings de AnimeThemes</button>`;
    const srcTag = t => (t.src === 'mal' ? ' · MAL' : '');
    const groups = [...new Set((row.songs || []).map(t => t.entry))];
    const malBtn = row.songsMal
        ? ''
        : ` <button type="button" class="chip-btn chip-btn--sm" onclick="topgLoadSongs(${i}, true)">+ Canciones de MyAnimeList</button>`;
    const songs = row.songsDone
        ? row.songs && row.songs.length
            ? `<select onchange="topgPickSong(${i}, this.value)" aria-label="Canción del puesto ${row.pos}">${groups
                  .map(
                      g =>
                          `<optgroup label="${esc(g)}">${row.songs
                              .map((t, k) => [t, k])
                              .filter(([t]) => t.entry === g)
                              .map(
                                  ([t, k]) =>
                                      `<option value="${k}" ${t.text === row.songText ? 'selected' : ''}>${esc(t.kind || 'OP')}${t.n || ''} · ${esc(t.text)}${t.eps ? ` (${esc(t.eps)})` : ''}${srcTag(t)}</option>`
                              )
                              .join('')}</optgroup>`
                  )
                  .join(
                      ''
                  )}<option value="" ${row.songs.some(t => t.text === row.songText) ? '' : 'selected'}>✏️ Escrita a mano</option></select>${malBtn}`
            : `<span class="ranker-help ranker-help--small">No hay canciones de este anime en Anison Charts${row.songsMal ? ' ni en MyAnimeList' : ''}: escríbela a mano.</span>${malBtn}`
        : row.root
          ? `<button type="button" class="chip-btn chip-btn--sm" onclick="topgLoadSongs(${i})">🎤 Buscar canciones</button>`
          : '';
    const q = encodeURIComponent(`${row.name} opening ${row.songText ? row.songText.replace(/"/g, '') : ''}`.trim());
    return `
        <article class="topg-row${row.status !== 'ok' ? ' topg-row--warn' : ''}">
            <div class="topg-head">
                <span class="topg-pos">#${row.pos}</span>
                <span class="topg-change topg-change--${c.kind}">${esc(topgChangeText(c))}</span>
                <strong class="topg-name">${esc(row.name)}</strong> ${flag}
            </div>
            <div class="topg-body">
                <div class="topg-covers">${covers || '<span class="ranker-help ranker-help--small">Sin portadas</span>'}</div>
                <div class="topg-info">
                    <p class="topg-meta">${root ? `<a href="https://anilist.co/anime/${root.id}" target="_blank" rel="noopener">${esc(root.t)}</a> · ` : ''}STUDIO: ${esc((s.studios || 'UNKNOWN').toUpperCase())} · EPISODES: ${esc(s.episodes || 'UNKNOWN')}</p>
                    <details class="topg-details"><summary>Temporadas incluidas (${s.all.length - Object.keys(row.off || {}).length}/${s.all.length}) · Cambiar anime</summary>
                        <div class="topg-entries">${entries}</div>
                        <div class="topg-manual">
                            <input type="search" placeholder="Buscar otro anime en AniList" value="" onkeydown="if (event.key === 'Enter') topgManualSearch(${i}, this.value)" aria-label="Buscar otro anime para el puesto ${row.pos}">
                            <div id="topg-search-${i}" class="topg-results"></div>
                        </div>
                    </details>
                    <div class="topg-op">${themes}</div>
                    <div class="topg-op topg-songs" id="topg-songs-${i}">${songs}</div>
                    <div class="topg-fields">
                        <label>Canción <input type="text" id="topg-song-text-${i}" value="${esc(row.songText || '')}" placeholder='"Canción" by Artista' onchange="topgSetField(${i}, 'songText', this.value)"></label>
                        <label>Enlace de YouTube <input type="url" inputmode="url" value="${esc(row.videoLink || '')}" placeholder="Si no está en AnimeThemes" onchange="topgSetField(${i}, 'videoLink', this.value)"></label>
                        <a href="https://www.youtube.com/results?search_query=${q}" target="_blank" rel="noopener">🔎 Buscar en YouTube</a>
                        <label>Portada (URL) <input type="url" inputmode="url" value="${esc(row.coverOverride || '')}" placeholder="Opcional" onchange="topgSetCoverUrl(${i}, this.value)"></label>
                        <label>Inicio del vídeo (s) <input type="number" min="0" step="0.5" value="${esc(row.start || '')}" placeholder="Auto" onchange="topgSetField(${i}, 'start', this.value)"></label>
                    </div>
                    <button type="button" class="chip-btn chip-btn--sm" onclick="topgPreview(${i})">👁 Vista previa</button>
                    <div id="topg-preview-${i}" class="topg-preview"></div>
                </div>
            </div>
        </article>`;
}

function renderTopGlobal() {
    const list = document.getElementById('topgList');
    if (!list) return;
    const has = topG.rows.length > 0;
    document.getElementById('topgFile').textContent = has ? `${topG.file} · ${topG.rows.length} animes · año ${topG.year}` : '';
    document.getElementById('topgTools').hidden = !has;
    if (!has) {
        list.innerHTML = '';
        return;
    }
    const count = topgCount();
    const secs = topgSectionsFor(Math.max(0, ...topG.rows.map(r => r.pos)));
    const current = secs.find(s => s.id === topG.section) || secs[secs.length - 1] || secs[0];
    const pending = topG.rows.filter(r => r.status !== 'ok').length;
    const noOp = topG.rows.filter(r => r.root && !r.theme && !youtubeLink(r.videoLink)).length;
    document.getElementById('topgTabs').innerHTML = [
        ...secs.map(
            s =>
                `<button type="button" class="chip-btn chip-btn--sm${current && s.id === current.id && topG.filter !== 'review' ? ' accent-cyan' : ''}" onclick="topG.filter = ''; setTopgView('section', '${s.id}')">${s.label}</button>`
        ),
        `<button type="button" class="chip-btn chip-btn--sm${topG.filter === 'review' ? ' accent-magenta' : ''}" onclick="setTopgView('filter', topG.filter === 'review' ? '' : 'review')">⚠️ Para revisar (${pending})</button>`
    ].join('');
    document.getElementById('topgSummary').textContent =
        `${topG.rows.length - pending} de ${topG.rows.length} detectados · ${noOp} sin opening elegido ni enlace de YouTube.`;
    const rows =
        topG.filter === 'review'
            ? topG.rows.map((r, i) => [r, i]).filter(([r]) => r.status !== 'ok')
            : topG.rows.map((r, i) => [r, i]).filter(([r]) => current && r.pos <= current.from && r.pos >= current.to);
    list.innerHTML = rows.length
        ? rows.map(([r, i]) => topgRowHTML(r, i)).join('')
        : '<p class="ranker-help">No hay nada que revisar en esta sección.</p>';
    const countInput = document.getElementById('topgCount');
    countInput.max = Math.max(0, ...topG.rows.map(r => r.pos));
    countInput.value = count;
    document.getElementById('topgSeconds').value = topgSeconds();
    const noChanges = document.getElementById('topgNoChanges');
    if (noChanges) noChanges.checked = !!topG.noChanges;
    const total = Math.round(20 + count * topgSeconds() + topgSectionsFor(count).length * 3);
    document.getElementById('topgMontajeResumen').textContent =
        `Del puesto ${count} al 1 · ${topgSeconds()} s por puesto · ${topgSectionsFor(count).length} cabeceras · unos ${Math.floor(total / 60)} min con la intro y el outro${topG.noChanges ? ' · versión inicial, sin cambios de puesto' : ''}.`;
}
