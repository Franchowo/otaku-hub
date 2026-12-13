// Top global: CSV del top 200, detección de franquicias en AniList (simulado),
// plantillas con el cambio de puesto en color, script de vídeos y montaje.
const { chromium } = require('playwright');
const http = require('http'),
    fs = require('fs'),
    path = require('path');
const { ROOT, OUTPUT: SHOTS } = require('../helpers');
const server = http
    .createServer((req, res) => {
        let p = decodeURIComponent(req.url.split('?')[0]);
        if (p === '/') p = '/index.html';
        fs.readFile(path.join(ROOT, p), (e, d) => {
            if (e) {
                res.writeHead(404);
                return res.end();
            }
            const t = {
                '.html': 'text/html',
                '.js': 'text/javascript',
                '.css': 'text/css',
                '.json': 'application/json',
                '.png': 'image/png',
                '.woff2': 'font/woff2',
                '.mp4': 'video/mp4'
            };
            res.writeHead(200, { 'Content-Type': t[path.extname(p)] || 'application/octet-stream' });
            res.end(d);
        });
    })
    .listen(8788);
const results = [];
const check = (n, c, x = '') => results.push(`${c ? '✅' : '❌'} ${n}${x ? ' — ' + x : ''}`);

// «Steins;Gate» va entre comillas porque lleva el separador.
const CSV = [
    'Position;Title;Previous position;Change',
    '1;Made in Abyss;3;▲2',
    '2;"Steins;Gate";2;=',
    '3;Pokemon;1;▼2',
    '4;Pokemon Best Wishes!;;NEW!',
    '5;Kimi no Na wa.;9;',
    '6;Inexistente;6;='
].join('\r\n');

const cover = id => ({ extraLarge: `https://img.example/${id}.png`, large: '' });
const M = (id, romaji, format, year, eps, studios, rel = [], extra = {}) => ({
    id,
    idMal: id * 10,
    type: 'ANIME',
    format,
    episodes: eps,
    status: 'FINISHED',
    season: 'SPRING',
    seasonYear: year,
    startDate: { year, month: 4 },
    title: { romaji, english: null },
    synonyms: extra.synonyms || [],
    popularity: extra.popularity || 1000,
    coverImage: cover(id),
    studios: { nodes: studios.map(name => ({ name })) },
    nextAiringEpisode: null,
    relations: { edges: rel.map(([relationType, nid]) => ({ relationType, node: null, nid })) }
});
const MEDIA = {};
[
    M(
        101,
        'Made in Abyss',
        'TV',
        2017,
        13,
        ['Kinema Citrus'],
        [
            ['SEQUEL', 102],
            ['SIDE_STORY', 103],
            ['SPIN_OFF', 104],
            ['ADAPTATION', 900]
        ]
    ),
    M(102, 'Made in Abyss: Retsujitsu no Ougonkyou', 'TV', 2022, 12, ['MAPPA'], [['PREQUEL', 101]]),
    M(103, 'Made in Abyss: Fukaki Tamashii no Reimei', 'MOVIE', 2020, 1, ['Kinema Citrus']),
    M(104, 'Made in Abyss Chibi', 'ONA', 2023, 5, ['X']),
    M(201, 'Steins;Gate', 'TV', 2011, 24, ['WHITE FOX']),
    M(301, 'Pocket Monsters', 'TV', 1997, 276, ['OLM'], [['SEQUEL', 302]], { synonyms: ['Pokemon'] }),
    M(302, 'Pocket Monsters Best Wishes!', 'TV', 2010, 142, ['OLM'], [['PREQUEL', 301]], { synonyms: ['Pokemon Best Wishes!'] }),
    M(401, 'Kimi no Na wa.', 'MOVIE', 2016, 1, ['CoMix Wave'], [], { popularity: 900000 }),
    M(402, 'Suntory Minami Alps no Tennen Mizu', 'SPECIAL', 2016, 1, [], [], { synonyms: ['Kimi no Na wa.'], popularity: 50 })
].forEach(m => (MEDIA[m.id] = m));
MEDIA[900] = { ...M(900, 'Made in Abyss', 'MANGA', 2012, null, []), type: 'MANGA' };
// Las aristas llevan el nodo resumido, como AniList.
const withEdges = m => ({
    ...m,
    relations: {
        edges: m.relations.edges.map(e => {
            const n = MEDIA[e.nid];
            return {
                relationType: e.relationType,
                node: { id: n.id, type: n.type, format: n.format, title: n.title, synonyms: n.synonyms }
            };
        })
    }
});
const SEARCH = {
    'Made in Abyss': [101, 102],
    'Steins;Gate': [201],
    Pokemon: [301, 302],
    'Pokemon Best Wishes!': [302, 301],
    'Kimi no Na wa.': [402, 401]
};
let anilistCalls = 0;
// Openings de MyAnimeList (Jikan) por id de MAL; el resto, 404.
const JIKAN = {
    1010: ['1: "Deep in Abyss (ディープ・イン・アビス)" by Miyu Tomita, Mariya Ise (富田美憂) (eps 1-13)'],
    1020: ['1: "Katachi" by Riko (eps 1-12)', '2: "Hollow" by Reg (ep 13)'],
    2010: ['"Hacking to the Gate" by Kanako Itou (eps 1-24)']
};
let jikanCalls = 0;
// Anison Charts: un archivo por temporada. Steins;Gate (primavera 2011) no
// está: su canción sale de MyAnimeList.
const ANISON = {
    'spring-2017': {
        newAnime: [
            ['Made in Abyss', 1, 'OP', 'Deep in Abyss', 'Miyu Tomita, Mariya Ise'],
            ['Made in Abyss', 1, 'ED', 'Tabi no Hidarite', 'Miyu Tomita']
        ],
        ongoingAnime: []
    },
    'spring-2022': { newAnime: [['Made in Abyss: Retsujitsu no Ougonkyou', 1, 'OP', 'Katachi', 'Riko']] },
    'spring-2020': { movieSongs: [['Made in Abyss: Fukaki Tamashii no Reimei', null, 'ED', 'Hollow', 'Reg']] }
};
let anisonCalls = 0;
const anisonKeys = [];

const FAKE_PICKER = () => {
    window.__written = {};
    const folder = (prefix, name) => ({
        name,
        getDirectoryHandle: async sub => folder(`${prefix}${sub}/`, sub),
        getFileHandle: async file => ({
            createWritable: async () => ({
                write: async data => {
                    const b = new Uint8Array(data instanceof Blob ? await data.arrayBuffer() : data);
                    let bin = '';
                    if (!file.endsWith('.mp4') && !file.endsWith('.png'))
                        for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
                    window.__written[prefix + file] = { size: b.length, b64: bin ? btoa(bin) : '' };
                },
                close: async () => {}
            })
        })
    });
    window.showDirectoryPicker = async () => folder('', 'Top global 2026');
};

(async () => {
    const browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    const page = await context.newPage();
    page.on('pageerror', e => results.push(`⚠️ pageerror: ${e.message}`));
    await context.route(/cdnjs|fonts\.(googleapis|gstatic)/, r => r.fulfill({ status: 200, body: '' }));
    await context.route(/script\.google\.com/, r => {
        const cb = new URL(r.request().url()).searchParams.get('callback');
        r.fulfill({
            status: 200,
            contentType: 'text/javascript',
            body: `${cb}(${JSON.stringify({ status: 'success', auth: 'ok', data: [] })})`
        });
    });
    const png = fs.readFileSync(path.join(ROOT, 'assets/icons/icon-192.png'));
    await context.route(/img\.example/, r =>
        r.fulfill({ status: 200, contentType: 'image/png', body: png, headers: { 'Access-Control-Allow-Origin': '*' } })
    );
    await context.route(/api\.animethemes\.moe/, r => r.fulfill({ status: 503, body: '' }));
    await context.route(/anisonpreviews\.com/, r => {
        anisonCalls++;
        anisonKeys.push(r.request().url());
        const key = r
            .request()
            .url()
            .match(/season\/([a-z]+-\d+)\.json/)[1];
        if (!ANISON[key]) return r.fulfill({ status: 404, body: '' });
        r.fulfill({
            status: 200,
            contentType: 'application/json',
            headers: { 'Access-Control-Allow-Origin': '*' },
            body: JSON.stringify(ANISON[key])
        });
    });
    await context.route(/api\.jikan\.moe/, r => {
        jikanCalls++;
        const id = Number(
            r
                .request()
                .url()
                .match(/anime\/(\d+)\/themes/)[1]
        );
        if (!JIKAN[id]) return r.fulfill({ status: 404, contentType: 'application/json', body: '{"status":404}' });
        r.fulfill({
            status: 200,
            contentType: 'application/json',
            headers: { 'Access-Control-Allow-Origin': '*' },
            body: JSON.stringify({ data: { openings: JIKAN[id], endings: [] } })
        });
    });
    await context.route(/graphql\.anilist/, r => {
        anilistCalls++;
        const { query, variables } = JSON.parse(r.request().postData());
        const data = {};
        if (query.includes('id_in')) {
            data.Page = {
                media: variables.ids
                    .map(id => MEDIA[id])
                    .filter(Boolean)
                    .map(withEdges)
            };
        } else {
            Object.keys(variables)
                .filter(k => /^s\d+$/.test(k))
                .forEach(k => {
                    const ids = SEARCH[variables[k]] || [];
                    data['a' + k.slice(1)] = { media: ids.map(id => MEDIA[id]) };
                });
        }
        r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) });
    });
    await context.addInitScript(() => {
        try {
            localStorage.setItem('otaku_hub_access_key', 'k');
        } catch (e) {}
    });
    await context.addInitScript(FAKE_PICKER);
    await page.goto('http://localhost:8788/#/top-global');
    await page.waitForSelector('#topGlobalView.active');
    check('Pestaña «Top global» en Rankings', (await page.textContent('#subnav, nav, body')).includes('Top global'));

    // ===== CSV y cambios =====
    const parsed = await page.evaluate(csv => parseTopGlobalCsv(csv).map(r => [r.pos, r.name, topgChangeText(topgChange(r))]), CSV);
    check(
        'Lee el CSV con «;», comillas y BOM; el cambio sale del puesto anterior',
        JSON.stringify(parsed) ===
            JSON.stringify([
                [1, 'Made in Abyss', '▲ 2 (3)'],
                [2, 'Steins;Gate', '= (2)'],
                [3, 'Pokemon', '▼ 2 (1)'],
                [4, 'Pokemon Best Wishes!', 'NEW!'],
                [5, 'Kimi no Na wa.', '▲ 4 (9)'],
                [6, 'Inexistente', '= (6)']
            ]),
        JSON.stringify(parsed)
    );
    const fromChange = await page.evaluate(() =>
        [
            { pos: 5, prev: '', changeRaw: '+3' },
            { pos: 5, prev: '', changeRaw: '-2' },
            { pos: 5, prev: '', changeRaw: '↓4' }
        ].map(r => topgChangeText(topgChange(r)))
    );
    check(
        'Sin puesto anterior, lo deduce de Change (+3, -2, ↓4)',
        JSON.stringify(fromChange) === '["▲ 3 (8)","▼ 2 (3)","▼ 4 (1)"]',
        JSON.stringify(fromChange)
    );

    // ===== Detección =====
    await page.evaluate(() => (topgJikanGap = 0));
    await page.setInputFiles('#topgCsv', {
        name: 'all-time-top-200-2026-12-08.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('\uFEFF' + CSV)
    });
    await page.waitForFunction(() => /Listo/.test(document.getElementById('topgStatus').textContent), null, { timeout: 30000 });
    const det = await page.evaluate(() =>
        topG.rows.map(r => {
            const s = topgSummary(r);
            return {
                pos: r.pos,
                st: r.status,
                root: r.root,
                eps: s.episodes,
                std: s.studios,
                ids: (r.ids || []).slice().sort(),
                off: Object.keys(r.off || {}),
                cover: topgCoverUrl(r)
            };
        })
    );
    const by = p => det.find(d => d.pos === p);
    check('Año sacado del nombre del archivo', (await page.evaluate(() => topG.year)) === 2026);
    check(
        'Franquicia: recorre secuelas y especiales, no spin-offs ni el manga',
        JSON.stringify(by(1).ids) === '[101,102,103]',
        JSON.stringify(by(1).ids)
    );
    check(
        'Ficha: suma los episodios de la serie (13+12) con «+» por la película y junta los estudios',
        by(1).eps === '25+' && by(1).std === 'Kinema Citrus, MAPPA',
        `${by(1).eps} · ${by(1).std}`
    );
    check('Portada por defecto: la de la primera temporada', by(1).cover === 'https://img.example/101.png');
    check(
        'Una temporada que es otro puesto del top («Pokemon Best Wishes!») va desmarcada en «Pokemon»',
        JSON.stringify(by(3).off) === '["302"]' && by(3).eps === '276' && by(4).eps === '142',
        `${JSON.stringify(by(3).off)} · ${by(3).eps} · ${by(4).eps}`
    );
    check('Entre títulos iguales gana el más popular («Kimi no Na wa.» es la película)', by(5).root === 401);
    check('El que no existe queda «Sin encontrar» para buscarlo a mano', by(6).st === 'notfound' && by(2).st === 'ok');
    check('Pocas peticiones a AniList (búsquedas en lote)', anilistCalls <= 15, `${anilistCalls} peticiones`);

    // ===== Canciones: Anison Charts y, si no tiene, MyAnimeList =====
    await page.waitForFunction(() => topG.rows.filter(r => r.root).every(r => r.songsDone), null, { timeout: 30000 });
    const songs = await page.evaluate(() => topG.rows.map(r => r.songText || ''));
    check(
        'Canción rellenada sola: OP1 de Anison Charts y, si no lo tiene, de MyAnimeList',
        songs[0] === '"Deep in Abyss" by Miyu Tomita, Mariya Ise' && songs[1] === '"Hacking to the Gate" by Kanako Itou',
        JSON.stringify(songs.slice(0, 2))
    );
    const list0 = () => page.evaluate(() => topG.rows[0].songs.map(t => `${t.kind}${t.n || ''} ${t.song}${t.src === 'mal' ? '*' : ''}`));
    check(
        'Anison Charts: openings de todas las temporadas y los temas de la película (sin endings de la serie)',
        JSON.stringify(await list0()) === '["OP1 Deep in Abyss","OP1 Katachi","ED Hollow"]',
        JSON.stringify(await list0())
    );
    check('Sin canciones en ningún sitio, queda vacía para escribirla', songs[2] === '' && songs[5] === '');
    check('Jikan solo para los que Anison Charts no tiene', jikanCalls <= 4, `${jikanCalls} peticiones`);
    check('Un archivo de Anison Charts por temporada (en caché)', anisonCalls === new Set(anisonKeys).size, `${anisonCalls} peticiones`);
    const malParsed = await page.evaluate(() =>
        ['#3: "Gurenge (紅蓮華)" by LiSA (eps 1-19, 21)', 'Sin comillas by Nadie', '"Solo título"'].map(t => parseMalTheme(t))
    );
    check(
        'Lee los formatos de MyAnimeList',
        malParsed[0].n === 3 &&
            malParsed[0].text === '"Gurenge" by LiSA' &&
            malParsed[0].eps === 'eps 1-19, 21' &&
            malParsed[2].text === '"Solo título"',
        JSON.stringify(malParsed.map(x => x.text))
    );

    // ===== Vista =====
    await page.click('#topgTabs >> text=/^TOP 10$/');
    check(
        'Desplegable con las canciones por temporada',
        (await page.textContent('#topgList .topg-row:first-child .topg-songs select')).includes('OP1 · "Katachi" by Riko') &&
            (await page.$$('#topgList .topg-row:first-child .topg-songs optgroup')).length === 3
    );
    await page.selectOption('#topgList .topg-row:first-child .topg-songs select', '1');
    check('Elegir otra canción del desplegable', (await page.evaluate(() => topG.rows[0].songText)) === '"Katachi" by Riko');
    await page.click('#topgList .topg-row:first-child >> text=+ Canciones de MyAnimeList');
    await page.waitForFunction(() => topG.rows[0].songsMal);
    check(
        '«+ Canciones de MyAnimeList» añade las que faltan sin repetir',
        JSON.stringify(await list0()) === '["OP1 Deep in Abyss","OP1 Katachi","OP2 Hollow*","ED Hollow"]',
        JSON.stringify(await list0())
    );
    const rowsShown = await page.$$('#topgList .topg-row');
    check('Lista por secciones con los 6 puestos', rowsShown.length === 6, `${rowsShown.length}`);
    const firstText = await page.textContent('#topgList .topg-row');
    check(
        'Cada puesto: cambio, ficha y portadas para elegir',
        firstText.includes('▲ 2 (3)') &&
            firstText.includes('STUDIO: KINEMA CITRUS, MAPPA') &&
            firstText.includes('EPISODES: 25+') &&
            (await page.$$('#topgList .topg-row:first-child .topg-cover')).length === 3
    );
    await page.click('#topgList .topg-row:first-child .topg-cover:nth-child(2)');
    check(
        'Elegir otra portada (la de la película)',
        (await page.evaluate(() => topgCoverUrl(topG.rows[0]))) === 'https://img.example/103.png'
    );
    await page.click('#topgList .topg-row:first-child summary');
    await page.uncheck('#topgList .topg-row:first-child .topg-entry:nth-child(2) input');
    check('Desmarcar la película quita el «+»', (await page.evaluate(() => topgSummary(topG.rows[0]).episodes)) === '25');
    await page.click('#topgTabs >> text=/Para revisar/');
    check('«Para revisar» muestra solo el que falta', (await page.$$('#topgList .topg-row')).length === 1);
    await page.click('#topgTabs >> text=/^TOP 10$/');
    await page.click('#topgList .topg-row:first-child >> text=Openings de AnimeThemes');
    await page.waitForTimeout(300);
    check('AnimeThemes caído: lo avisa y propone YouTube', (await page.textContent('#toastRegion')).includes('YouTube'));
    await page.fill('#topgList .topg-row:first-child input[placeholder^="\\"Canción"]', '"Deep in Abyss" by Riko');
    await page.dispatchEvent('#topgList .topg-row:first-child input[placeholder^="\\"Canción"]', 'change');
    await page.fill('#topgList .topg-row:nth-child(2) input[type="url"][placeholder^="Si no"]', 'https://youtu.be/sg123');
    await page.dispatchEvent('#topgList .topg-row:nth-child(2) input[type="url"][placeholder^="Si no"]', 'change');
    await page.screenshot({ path: `${SHOTS}/top-global.png`, fullPage: true });

    // ===== Plantilla: el cambio con su color =====
    const colors = await page.evaluate(async () => {
        const out = {};
        for (const i of [0, 2, 1, 3]) {
            const canvas = await topgDraw(document.createElement('canvas'), topG.rows[i], 1);
            const d = canvas.getContext('2d').getImageData(1485, 92, 345, 75).data;
            const count = { g: 0, r: 0, b: 0, o: 0 };
            for (let k = 0; k < d.length; k += 4) {
                const [R, G, B] = [d[k], d[k + 1], d[k + 2]];
                if (G > 180 && R < 120 && B < 150) count.g++;
                if (R > 200 && G < 110 && B < 110) count.r++;
                if (B > 200 && R < 120 && G > 120 && G < 200) count.b++;
                if (R > 200 && G > 140 && G < 200 && B < 90) count.o++;
            }
            out[topgChange(topG.rows[i]).kind] = count;
        }
        return out;
    });
    check(
        'Plantilla negra con el cambio en color: verde sube, rojo baja, azul igual, naranja nuevo',
        colors.up.g > 50 && colors.down.r > 50 && colors.same.b > 50 && colors.new.o > 50 && colors.up.r < 5 && colors.down.g < 5,
        JSON.stringify(colors)
    );
    // ===== Versión inicial: plantilla sin el cuadro del cambio =====
    await page.check('#topgNoChanges');
    const inicial = await page.evaluate(async () => {
        // Con una temporada elegida en la vista Plantillas tampoco se escribe «FALL 2026» en el hueco.
        const prevTpl = plantillas.template;
        plantillas.template = 'fall';
        const canvas = await topgDraw(document.createElement('canvas'), topG.rows[0], 1);
        plantillas.template = prevTpl;
        const d = canvas.getContext('2d').getImageData(1485, 92, 345, 75).data;
        let opaque = 0;
        for (let k = 3; k < d.length; k += 4) if (d[k] > 0) opaque++;
        const pos = canvas.getContext('2d').getImageData(100, 100, 10, 10).data[3];
        return { opaque, pos, saved: JSON.parse(localStorage.getItem('top_global_v1')).noChanges };
    });
    check(
        'Versión inicial: la plantilla no tiene el cuadro del cambio de puesto ni texto en su lugar (el resto sigue igual)',
        inicial.opaque === 0 && inicial.pos === 255 && inicial.saved === true,
        JSON.stringify(inicial)
    );
    check('Versión inicial: el resumen del montaje lo dice', (await page.textContent('#topgMontajeResumen')).includes('versión inicial'));
    await page.uncheck('#topgNoChanges');
    const tpl = await page.evaluate(() => topgPlantillaRow(topG.rows[0]));
    check(
        'La ficha de la plantilla usa el nombre del CSV y la canción escrita',
        tpl.anime === 'Made in Abyss' && tpl.song === '"Deep in Abyss" by Riko'
    );

    // ===== Script de vídeos =====
    const vids = await page.evaluate(() => buildVideoScript('cmd', { list: topgDownloadList(), folder: topgFolder(), seasons: [] }));
    check(
        'Script de vídeos: carpeta del año, puestos con 3 cifras, web de AnimeThemes por temporada y tu enlace de YouTube',
        vids.startsWith('<# : OTAKU HUB') &&
            vids.includes("$dir = Join-Path $base 'Top global 2026'") &&
            vids.includes('$Temporadas = @()') &&
            /AT-Web 101 'OP' 1 'Deep in Abyss' 'made_in_abyss' \(Join-Path \$dir '001 - Made in Abyss - OP1 - Deep in Abyss\.webm'\) '2017\/spring'/.test(
                vids
            ) &&
            vids.includes("'https://youtu.be/sg123'") &&
            vids.includes("if (Ya-Esta '006' '006 - Inexistente - OP1')"),
        vids
            .split('\r\n')
            .filter(l => l.includes("Ya-Esta '001'"))
            .join('')
            .slice(0, 300)
    );

    // La canción elegida manda: una de otra temporada se busca en esa temporada,
    // aunque el opening de AnimeThemes cargado sea otro.
    const elegido = await page.evaluate(() => {
        const row = topG.rows[0];
        const k = row.songs.findIndex(t => t.song === 'Katachi');
        const media = topgSummary(row).all.find(m => m.t === row.songs[k].entry);
        const prev = { theme: row.theme, themes: row.themes, songText: row.songText };
        row.theme = {
            anilistId: 101,
            slug: 'OP1',
            song: 'Deep in Abyss',
            video: 'https://v.animethemes.moe/A-OP1.webm',
            download: 'https://v.animethemes.moe/A-OP1.webm'
        };
        row.themes = null;
        topgPickSong(0, k);
        const sinTemas = topgDownloadList()[0];
        row.themes = [
            row.theme,
            {
                anilistId: media.id,
                slug: 'OP1',
                song: 'Katachi',
                video: 'https://v.animethemes.moe/M-OP1.webm',
                download: 'https://v.animethemes.moe/M-OP1-NC.webm'
            }
        ];
        const conTemas = topgDownloadList()[0];
        Object.assign(row, prev);
        saveTopG();
        return {
            id: media.id,
            sinTemas: [sinTemas.source, sinTemas.item.anilistId, sinTemas.item.song],
            conTemas: [conTemas.source, conTemas.url]
        };
    });
    check(
        'Script de vídeos: baja la canción elegida, no el primer opening de AnimeThemes',
        elegido.sinTemas.join() === `buscar,${elegido.id},Katachi` &&
            elegido.conTemas.join() === 'animethemes,https://v.animethemes.moe/M-OP1-NC.webm',
        JSON.stringify(elegido)
    );

    // ===== Montaje =====
    const mont = await page.evaluate(() => buildTopgMontajeScript('cmd'));
    check(
        'Montaje: secciones con cabecera, bloques de 10 y sin restos de la plantilla',
        mont.startsWith('<# : OTAKU HUB') &&
            mont.includes("$Secciones = @(@{ Id = 'top10'; Nombre = 'TOP 10'; Desde = 6; Hasta = 1 })") &&
            mont.includes('$Segundos = 10') &&
            mont.includes("Join-Path $Dir 'Top global 2026.mp4'") &&
            mont.includes('$Bloque = 10') &&
            !/__[A-Z]+__/.test(mont),
        mont.split('\r\n').find(l => l.startsWith('$Secciones'))
    );
    const secs = await page.evaluate(() =>
        topgSectionsFor(200)
            .map(s => `${s.label}:${s.from}-${s.to}`)
            .join(' ')
    );
    check(
        'Con 200 puestos: TOP 200 (200-151), 150, 100, 50 (50-11) y 10',
        secs === 'TOP 200:200-151 TOP 150:150-101 TOP 100:100-51 TOP 50:50-11 TOP 10:10-1',
        secs
    );
    await page.evaluate(() => {
        topG.rows[0].start = '42,5';
    });
    check(
        'Segundo de inicio a mano (con coma)',
        (await page.evaluate(() => buildTopgMontajeScript('ps1'))).includes('$Inicios = @{ 1 = 42.5 }')
    );
    await page.click('#btn-topg-montaje');
    await page.waitForFunction(() => window.__written['montar-video-top.bat'], null, { timeout: 30000 });
    const names = Object.keys(await page.evaluate(() => window.__written)).sort();
    check(
        'Preparar montaje: plantillas, cabecera, intro, outro y el script',
        JSON.stringify(names) ===
            JSON.stringify([
                'intro.mp4',
                'montar-video-top.bat',
                'outro.mp4',
                'plantillas/001 - Made in Abyss.png',
                'plantillas/002 - Steins;Gate.png',
                'plantillas/003 - Pokemon.png',
                'plantillas/004 - Pokemon Best Wishes!.png',
                'plantillas/005 - Kimi no Na wa.png',
                'plantillas/006 - Inexistente.png',
                'plantillas/cabecera-top10.png'
            ]),
        names.join(' | ')
    );

    // ===== AniList cortó a mitad: anime elegido pero sin ficha =====
    const healed = await page.evaluate(async () => {
        const row = topG.rows[0];
        topG.media = {};
        row.ids = [];
        row.songsDone = false;
        await detectTopGlobal(true);
        return { ids: row.ids.slice().sort(), std: topgSummary(row).studios, cover: !!topgCoverUrl(row) };
    });
    check(
        '«Detectar los que faltan» pide las fichas que se quedaron sin pedir',
        JSON.stringify(healed.ids) === '[101,102,103]' && healed.std !== '' && healed.cover,
        JSON.stringify(healed)
    );

    // ===== Rellenar canciones sin ficha: la pide sola y luego busca =====
    await page.evaluate(() => {
        const row = topG.rows[0];
        topG.media = {};
        row.ids = [];
        row.songs = null;
        row.songsDone = false;
        row.songText = '';
        topgFillSongs();
    });
    await page.waitForFunction(() => topG.rows[0].songsDone && !topgBusy && !topgSongsBusy, null, { timeout: 30000 });
    check(
        '«Rellenar canciones» pide antes la ficha que falta y rellena la canción',
        (await page.evaluate(() => topG.rows[0].songText)) === '"Deep in Abyss" by Miyu Tomita, Mariya Ise',
        await page.evaluate(() => topG.rows[0].songText)
    );

    console.log(results.join('\n'));
    await browser.close();
    server.close();
})().catch(e => {
    console.error(e);
    console.log(results.join('\n'));
    server.close();
    process.exit(1);
});
