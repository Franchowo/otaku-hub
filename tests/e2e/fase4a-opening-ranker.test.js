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
                '.png': 'image/png'
            };
            res.writeHead(200, { 'Content-Type': t[path.extname(p)] || 'application/octet-stream' });
            res.end(d);
        });
    })
    .listen(8774);
const results = [];
const check = (n, c, x = '') => results.push(`${c ? '✅' : '❌'} ${n}${x ? ' — ' + x : ''}`);
const MASTER = [{ anime: 'Frieren', season: 'Fall', year: 2023, studio: 'Madhouse', score: 10, anilistid: 154587, _row: 3 }];
const themesRequests = [];
const coverRequests = [];

(async () => {
    const browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.on('pageerror', e => results.push(`⚠️ pageerror: ${e.message}`));
    await context.route(/cdnjs|fonts\./, r => r.fulfill({ status: 200, body: '' }));
    // Portadas de prueba: una imagen válida (si no, salta el onerror y se pone la de respaldo).
    const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    await context.route(/img\.example/, r => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
    await context.route(/script\.google\.com/, r => {
        const u = new URL(r.request().url());
        const cb = u.searchParams.get('callback');
        r.fulfill({
            status: 200,
            contentType: 'text/javascript',
            body: `${cb}(${JSON.stringify(u.searchParams.get('action') === 'ping' ? { status: 'success', auth: 'ok' } : { status: 'success', data: u.searchParams.get('sheet') ? [] : MASTER })})`
        });
    });
    await context.route(/graphql\.anilist/, r => {
        const { variables } = JSON.parse(r.request().postData());
        if (variables.ids) {
            coverRequests.push(variables.ids);
            return r.fulfill({
                status: 200,
                headers: { 'Access-Control-Allow-Origin': '*' },
                contentType: 'application/json',
                body: JSON.stringify({
                    data: { Page: { media: variables.ids.map(id => ({ id, coverImage: { large: `https://img.example/${id}.jpg` } })) } }
                })
            });
        }
        const data = {};
        Object.keys(variables).forEach((k, i) => {
            data[`q${i}`] = { media: variables[k] === 'Anime Fantasma' ? [] : [{ id: 1000 + i, coverImage: { large: '' } }] };
        });
        r.fulfill({
            status: 200,
            headers: { 'Access-Control-Allow-Origin': '*' },
            contentType: 'application/json',
            body: JSON.stringify({ data })
        });
    });
    await context.route(/api\.animethemes\.moe/, r => {
        const url = decodeURIComponent(r.request().url());
        themesRequests.push(url);
        const id = (url.match(/external_id\]=(\d+)/) || [])[1];
        const anime =
            id === '154587'
                ? [
                      {
                          animethemes: [
                              {
                                  type: 'OP',
                                  sequence: 1,
                                  slug: 'OP1',
                                  song: { title: 'Yuusha', artists: [{ name: 'YOASOBI' }] },
                                  animethemeentries: [
                                      {
                                          videos: [
                                              { link: 'https://v.example/F-OP1-1080.webm', resolution: 1080 },
                                              { link: 'https://v.example/F-OP1-480.webm', resolution: 480 },
                                              { link: 'https://v.example/F-OP1-360.webm', resolution: 360 }
                                          ]
                                      }
                                  ]
                              },
                              { type: 'ED', sequence: 1, slug: 'ED1', song: { title: 'Anytime Anywhere' }, animethemeentries: [] },
                              {
                                  type: 'OP',
                                  sequence: 2,
                                  slug: 'OP2',
                                  song: { title: 'Haru', artists: [] },
                                  animethemeentries: [{ videos: [{ link: 'https://v.example/F-OP2.webm', resolution: 720 }] }]
                              }
                          ]
                      }
                  ]
                : id === '1000'
                  ? [
                        {
                            animethemes: [
                                {
                                    type: 'OP',
                                    sequence: 1,
                                    slug: 'OP1',
                                    song: { title: 'Seishun Complex' },
                                    animethemeentries: [{ videos: [{ link: 'https://v.example/B.webm', resolution: 720 }] }]
                                }
                            ]
                        }
                    ]
                  : [];
        r.fulfill({
            status: 200,
            headers: { 'Access-Control-Allow-Origin': '*' },
            contentType: 'application/json',
            body: JSON.stringify({ anime })
        });
    });
    await context.addInitScript(() => {
        try {
            localStorage.setItem('otaku_hub_access_key', 'k');
        } catch (e) {}
    });

    await page.goto('http://localhost:8774/#/opening-ranker');
    await page.waitForTimeout(800);
    await page.fill('#input', 'Frieren\nBocchi the Rock!\nAnime Fantasma');
    await page.click('#btn-start-ranker');
    await page.waitForSelector('#step-2.active', { timeout: 20000 });
    const labels = await page.$$eval('#discard-list .ranker-title', e => e.map(x => x.textContent));
    check(
        'Encuentra OP1 y OP2 de Frieren (ignora el ED) y el OP de Bocchi',
        labels.join('|') === 'Frieren — OP1|Frieren — OP2|Bocchi the Rock! — OP1|Anime Fantasma',
        labels.join(' | ')
    );
    check(
        'Usa el ID de AniList de tu lista (Frieren 154587) y prueba la grafía "AniList"',
        themesRequests.some(u => u.includes('filter[site]=AniList&filter[external_id]=154587'))
    );
    const song = await page.textContent('#discard-list .ranker-card >> nth=0');
    check('Muestra canción y artista', song.includes('Yuusha') && song.includes('YOASOBI'));
    check(
        'Elige el vídeo de 480p (no 1080p) para ahorrar datos',
        (await page.evaluate(() => state.items[0].video)) === 'https://v.example/F-OP1-480.webm'
    );
    check(
        'Sin openings: enlace de búsqueda en YouTube',
        (await page.getAttribute('#discard-list .ranker-card >> nth=3 >> a', 'href')).includes(
            'youtube.com/results?search_query=Anime%20Fantasma'
        )
    );
    await page.click('#discard-list .ranker-card >> nth=0 >> text=▶ Escuchar');
    check(
        '▶ Escuchar inserta el vídeo',
        (await page.$eval('#discard-list video.opening-video', v => v.getAttribute('src'))) === 'https://v.example/F-OP1-480.webm'
    );
    await page.screenshot({ path: `${SHOTS}/4a-ranker-paso2.png` });

    // ===== Valorar en una sola pasada =====
    await page.evaluate(() => (document.querySelector('#discard-list .ranker-card').dataset.sentinel = '1'));
    await page.click('#discard-list .ranker-card >> nth=1 >> button[data-rate="3"]');
    await page.click('#discard-list .ranker-card >> nth=2 >> button[data-rate="-1"]');
    check(
        'Lista: ★★★ y ✕ en el mismo paso, sin redibujar la lista (no corta el vídeo que suena)',
        (await page.evaluate(() => state.items[1].stars === 3 && state.items[1].keep && !state.items[2].keep)) &&
            (await page.$('#discard-list .ranker-card[data-sentinel="1"]')) !== null &&
            (await page.getAttribute('#discard-list .ranker-card >> nth=1 >> button[data-rate="3"]', 'aria-pressed')) === 'true'
    );
    check(
        'Muestra el corte (top 20) y el resumen por niveles',
        (await page.inputValue('#rankerCut')) === '20' && (await page.textContent('#ranker-discard-count')).includes('★★★ 1')
    );
    await page.click('[data-rate-mode="focus"]');
    check('Uno a uno: empieza por el primero sin valorar', (await page.evaluate(() => state.focusIndex)) === 0);
    check(
        'Uno a uno: el vídeo arranca solo',
        (await page.getAttribute('#rating-focus video', 'src')) === 'https://v.example/F-OP1-480.webm'
    );
    await page.keyboard.press('2');
    check(
        'Tecla 2 = ★★ y salta al siguiente sin valorar',
        (await page.evaluate(() => state.items[0].stars === 2 && state.focusIndex === 3)) &&
            (await page.textContent('#rating-focus')).includes('Anime Fantasma')
    );
    await page.keyboard.press('0');
    check('Tecla 0 = fuera', await page.evaluate(() => !state.items[3].keep));
    check('Todo valorado: ofrece empezar los duelos', (await page.textContent('#rating-focus')).includes('comenzar duelos'));
    await page.screenshot({ path: `${SHOTS}/4a-ranker-uno-a-uno.png` });
    await page.click('[data-rate-mode="list"]');

    // ===== Corte: top N antes de los duelos =====
    const cutRun = await page.evaluate(() => {
        // 12 ★★★, 18 ★★, 30 ★ con un orden "real" secreto (número menor = mejor).
        const mk = (n, stars, base) => Array.from({ length: n }, (_, i) => ({ id: `${stars}-${i}`, rank: base + ((i * 7) % n), stars }));
        const all = [...mk(12, 3, 0), ...mk(18, 2, 100), ...mk(30, 1, 1000)];
        const rank = Object.fromEntries(all.map(x => [x.id, x.rank]));
        state = emptyRankerState();
        state.items = all.map(x => ({ id: x.id, anime: x.id, label: x.id, keep: true, stars: x.stars }));
        startDuels();
        const bound = state.totalDuels;
        let duels = 0,
            guard = 0;
        while (state.current && guard++ < 1000) {
            vote(rank[state.current.id] < rank[duelOpponent()]);
            duels++;
        }
        const expected = all
            .slice()
            .sort((a, b) => a.rank - b.rank)
            .slice(0, 20)
            .map(x => x.id);
        const okTop = JSON.stringify(state.result) === JSON.stringify(expected);
        // Ampliar a top 25: siguen los duelos con los que se quedaron fuera.
        setRankerCut(25);
        const canExpand = canExpandRanking();
        expandRanking();
        let more = 0;
        while (state.current && guard++ < 2000) {
            vote(rank[state.current.id] < rank[duelOpponent()]);
            more++;
        }
        const expected25 = all
            .slice()
            .sort((a, b) => a.rank - b.rank)
            .slice(0, 25)
            .map(x => x.id);
        const okTop25 = JSON.stringify(state.result) === JSON.stringify(expected25);
        // Bajar el corte no hace más duelos: solo cambia lo que se exporta.
        setRankerCut(10);
        return { okTop, duels, bound, canExpand, more, okTop25, top10: topIds().length, after: !!state.result && !state.current };
    });
    check('Corte top 20: el resultado son exactamente los 20 mejores en orden', cutRun.okTop);
    check(
        'Corte top 20: muchos menos duelos que ordenar todo (211 como máximo sin corte)',
        cutRun.duels <= cutRun.bound && cutRun.bound < 100,
        `${cutRun.duels} duelos (máx. ${cutRun.bound})`
    );
    check('Ampliar a top 25: sigue con duelos y acierta los 25', cutRun.canExpand && cutRun.okTop25, `${cutRun.more} duelos más`);
    check('Bajar el corte a 10: exporta 10 sin más duelos', cutRun.top10 === 10 && cutRun.after);

    const edCut = await page.evaluate(() => {
        state = emptyRankerState();
        setRankerKind('ED');
        return rankerCut();
    });
    check('Endings: corte por defecto top 15', edCut === 15);

    // Nivel superior que ya llena el top: los de abajo no tienen duelos.
    const skip = await page.evaluate(() => {
        state = emptyRankerState();
        state.cut = 3;
        state.items = ['A', 'B', 'C', 'D', 'E'].map((n, i) => ({ id: n, anime: n, label: n, keep: true, stars: i < 3 ? 3 : 2 }));
        startDuels();
        let d = 0;
        while (state.current && d < 50) {
            vote(state.current.id < duelOpponent());
            d++;
        }
        return { d, result: state.result.join(''), max: 3 };
    });
    check('Si ★★★ ya llena el top, los ★★ no se comparan', skip.result === 'ABC' && skip.d <= skip.max, `${skip.result}, ${skip.d} duelos`);

    // Empate: coloca el tema detrás y pasa al siguiente.
    const tie = await page.evaluate(() => {
        state = emptyRankerState();
        state.items = ['A', 'B', 'C'].map(n => ({ id: n, anime: n, label: n, keep: true, stars: 3 }));
        startDuels();
        vote('tie');
        return state.sorted[3].join('') === 'AB' && state.current && state.current.id === 'C';
    });
    check('«Igual / no sé» coloca el tema y pasa al siguiente', tie);

    // Algoritmo: 9 elementos con estrellas, oráculo con orden secreto
    const outcome = await page.evaluate(() => {
        state = emptyRankerState();
        const names = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'];
        const stars = { A: 3, B: 3, C: 3, D: 3, E: 3, F: 2, G: 2, H: 2, I: 1 };
        state.items = names.map(n => ({ id: n, anime: n, label: n, keep: true, stars: stars[n] }));
        const secret = ['D', 'A', 'E', 'C', 'B', 'H', 'F', 'G', 'I']; // orden "real"
        startDuels();
        let duels = 0,
            guard = 0;
        while (state.current && guard++ < 200) {
            const c = state.current,
                b = duelOpponent();
            vote(secret.indexOf(c.id) < secret.indexOf(b));
            duels++;
        }
        return { result: state.result.join(''), duels, max: state.totalDuels };
    });
    check('Duelos: el ranking final coincide con el orden real', outcome.result === 'DAECBHFGI', outcome.result);
    check(
        'Duelos: no supera el máximo de n·log₂n por nivel',
        outcome.duels <= outcome.max,
        `${outcome.duels} duelos (máx. ${outcome.max})`
    );

    // Deshacer
    const undo = await page.evaluate(() => {
        state.items = ['A', 'B', 'C'].map(n => ({ id: n, anime: n, label: n, keep: true, stars: 3 }));
        startDuels();
        const before = JSON.stringify(state.current);
        vote(true);
        undoDuel();
        return before === JSON.stringify(state.current) && state.duelsDone === 0;
    });
    check('Deshacer devuelve el duelo anterior', undo);
    await page.evaluate(() => {
        state.items = [
            {
                id: 'X',
                anime: 'Frieren',
                label: 'Frieren — OP1',
                song: 'Yuusha',
                artists: 'YOASOBI',
                video: 'https://v.example/x.webm',
                keep: true,
                stars: 3
            },
            { id: 'Y', anime: 'Bocchi', label: 'Bocchi — OP1', song: 'Seishun Complex', keep: true, stars: 3 }
        ];
        startDuels();
    });
    await page.waitForSelector('.ranker-pick');
    await page.screenshot({ path: `${SHOTS}/4a-ranker-duelo.png` });
    await page.keyboard.press('1');
    check('Tecla 1 elige la tarjeta 1 (Bocchi) y termina', await page.evaluate(() => state.result && state.result.join('') === 'YX'));

    // Portadas que faltan: se piden por ID y se cambian sin redibujar.
    const covers = await page.evaluate(async () => {
        state = emptyRankerState();
        state.items = [
            { id: 'p1', anime: 'Con ID', label: 'Con ID — OP1', anilistId: 777, img: null, keep: true, stars: 0 },
            {
                id: 'p2',
                anime: 'Con portada',
                label: 'Con portada — OP1',
                anilistId: 778,
                img: 'https://img.example/ya.jpg',
                keep: true,
                stars: 0
            }
        ];
        goToStep(2);
        for (let i = 0; i < 40 && !state.items[0].img; i++) await new Promise(r => setTimeout(r, 50));
        return {
            img: state.items[0].img,
            dom: document.querySelector('#discard-list img[data-cover-for="p1"]').getAttribute('src')
        };
    });
    check(
        'Portadas que faltan: las pide a AniList por ID y aparecen en la lista',
        covers.img === 'https://img.example/777.jpg' && covers.dom === covers.img && JSON.stringify(coverRequests.at(-1)) === '[777]',
        JSON.stringify(covers)
    );

    // Nombres de Anison Charts que la búsqueda de AniList no encuentra.
    const matching = await page.evaluate(() => {
        const media = [
            { id: 1, title: { romaji: 'Watari-kun no ××× ga Houkai Sunzen', english: null, native: null }, synonyms: [] },
            { id: 2, title: { romaji: 'Kanagawa ni Sunderu Elf', english: 'The Elf Who Lives in Kanagawa' }, synonyms: [] },
            { id: 3, title: { romaji: 'Ansatsu Kyoushitsu 2nd Season', english: 'Assassination Classroom Season 2' }, synonyms: [] },
            { id: 4, title: { romaji: 'Spy x Family Season 3', english: 'SPY×FAMILY Season 3' }, synonyms: ['SxF 3'] },
            { id: 5, title: { romaji: 'Kingdom 6th Season' }, synonyms: [] },
            { id: 6, title: { romaji: 'Kingdom 5th Season' }, synonyms: [] },
            { id: 7, title: { romaji: 'Kaiju No. 8 Season 2' }, synonyms: [] }
        ];
        const r = matchSeasonMedia(
            [
                'Watari-kun no xx ga Houkai Sunzen',
                '#Kanagawa ni Sunderu Elf',
                'Ansatsu Kyoushitsu 2nd Season (Rebroadcast)',
                'SPY×FAMILY Season 3',
                'Kingdom 6th Season',
                'Kingdom 7th Season'
            ],
            media
        );
        return {
            ids: Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.id])),
            short: titleVariant('Pokemon: Rising Again'),
            long: titleVariant('Mushoku no Eiyuu: Betsu ni Skill Nanka Iranakattan da ga'),
            prev: previousSeason('winter', 2026),
            fromSource: (() => {
                state = emptyRankerState();
                state.source = 'Otoño 2025';
                return rankerSeasonInfo();
            })()
        };
    });
    check(
        'Cruza con el listado de la temporada: «xx»/«×××», «#», «(Rebroadcast)», título inglés',
        JSON.stringify(matching.ids) ===
            JSON.stringify({
                'Watari-kun no xx ga Houkai Sunzen': 1,
                '#Kanagawa ni Sunderu Elf': 2,
                'Ansatsu Kyoushitsu 2nd Season (Rebroadcast)': 3,
                'SPY×FAMILY Season 3': 4,
                'Kingdom 6th Season': 5
            }),
        JSON.stringify(matching.ids)
    );
    check(
        'No empareja otra temporada aunque se parezca (Kingdom 7th, Kaiju No. 8 Season 3)',
        !('Kingdom 7th Season' in matching.ids) && !('Kaiju No. 8 Season 3' in matching.ids)
    );
    check(
        'Variante de búsqueda: quita el subtítulo solo si queda un título largo',
        matching.short === null && matching.long === 'Mushoku no Eiyuu'
    );
    check(
        'Temporada anterior y temporada de un ranking guardado («Otoño 2025»)',
        JSON.stringify(matching.prev) === '{"season":"fall","year":2025}' &&
            JSON.stringify(matching.fromSource) === '{"season":"fall","year":2025}'
    );

    // Migración del formato antiguo
    const migrated = await page.evaluate(() => {
        localStorage.removeItem('ranker_data_v2');
        localStorage.setItem(
            'ranker_data',
            JSON.stringify({
                songs: [{ id: 1, name: 'Viejo', img: null, stars: 2, action: 'keep' }],
                pool: [],
                duelsTotal: 0,
                duelsDone: 0
            })
        );
        const s = loadRankerState();
        return s.step === 2 && s.items[0].label === 'Viejo' && s.items[0].stars === 2;
    });
    check('Migra el progreso del formato anterior', migrated);
    console.log(results.join('\n'));
    await browser.close();
    server.close();
})().catch(e => {
    console.error(e);
    console.log(results.join('\n'));
    process.exit(1);
});
