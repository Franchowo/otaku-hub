// Ranker: cargar de golpe todos los OP o ED de una temporada (Anison Charts),
// con los vídeos de AnimeThemes y sin él (caído).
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
    .listen(8784);
const results = [];
const check = (n, c, x = '') => results.push(`${c ? '✅' : '❌'} ${n}${x ? ' — ' + x : ''}`);
const cors = { 'Access-Control-Allow-Origin': '*' };

// Formato real de anisonpreviews.com/data/season/<temporada>-<año>.json
const SEASON = {
    newAnime: [
        ['Kusuriya no Hitorigoto', 1, 'OP', 'Hana ni Natte', 'Ryokuoushoku Shakai'],
        ['Kusuriya no Hitorigoto', 1, 'ED', 'Aikotoba', 'Aimyon'],
        ['Kusuriya no Hitorigoto', 2, 'OP', 'Ai wa Kusuri', 'Uru'],
        ['Anime Nuevo', 1, 'OP', 'Canción Sin Vídeo', 'Grupo X'],
        ['Anime Nuevo', 1, 'TM', 'Tema Único', 'Grupo X']
    ],
    ongoingAnime: [
        ['Meitantei Conan', ['76'], 'ED', 'Ai de Zenbu', 'Mai Kuraki'],
        ['One Piece', ['27'], 'OP', 'Dear Sunrise', 'Maki Otsuki']
    ],
    movieSongs: [['Película X', null, 'OP', 'Tema de Película', 'Alguien']],
    specialSongs: [['Especial X', '8', 'ED', 'Tema Especial', 'Alguien']],
    insertSongs: [['Kusuriya no Hitorigoto', '5', 'IN', 'Insert', 'Alguien']],
    source: 'x'
};
const IDS = { 'Kusuriya no Hitorigoto': 161645, 'Anime Nuevo': 999, 'Meitantei Conan': 235, 'One Piece': 21 };
const theme = (type, sequence, title, link) => ({
    type,
    sequence,
    slug: `${type}${sequence}`,
    song: { title, artists: [] },
    animethemeentries: [{ videos: [{ link, resolution: 720 }] }]
});

(async () => {
    const browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.on('pageerror', e => results.push(`⚠️ pageerror: ${e.message}`));
    await context.route(/cdnjs|fonts\./, r => r.fulfill({ status: 200, body: '' }));
    let serverVersion = 6;
    const exportPosts = [];
    await context.route(/script\.google\.com/, r => {
        const req = r.request();
        if (req.method() === 'POST') {
            const body = JSON.parse(req.postData() || '{}');
            if (body.action === 'export_ranker') {
                exportPosts.push(body);
                return r.fulfill({
                    status: 200,
                    headers: cors,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        status: 'success',
                        url: 'https://docs.google.com/spreadsheets/d/ABC',
                        name: body.title,
                        rows: body.rows.length
                    })
                });
            }
            return r.fulfill({
                status: 200,
                headers: cors,
                contentType: 'application/json',
                body: JSON.stringify({ status: 'success', data: [] })
            });
        }
        const u = new URL(req.url());
        const cb = u.searchParams.get('callback');
        r.fulfill({
            status: 200,
            contentType: 'text/javascript',
            body: `${cb}(${JSON.stringify(u.searchParams.get('action') === 'ping' ? { status: 'success', auth: 'ok', version: serverVersion } : { status: 'success', data: [] })})`
        });
    });
    const anisonRequests = [];
    await context.route(/anisonpreviews\.com/, r => {
        const url = r.request().url();
        anisonRequests.push(url);
        if (url.endsWith('/fall-2026.json'))
            return r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(SEASON) });
        r.fulfill({ status: 404, headers: cors, body: 'Not found' });
    });
    await context.route(/graphql\.anilist/, r => {
        const { variables } = JSON.parse(r.request().postData());
        const data = {};
        Object.keys(variables).forEach((k, i) => {
            data[`q${i}`] = { media: IDS[variables[k]] ? [{ id: IDS[variables[k]], coverImage: { large: '' } }] : [] };
        });
        r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ data }) });
    });
    let animethemesDown = false;
    const themesRequests = [];
    await context.route(/api\.animethemes\.moe/, r => {
        const url = decodeURIComponent(r.request().url());
        themesRequests.push(url);
        if (animethemesDown) return r.fulfill({ status: 503, body: 'down' });
        let anime = [];
        if (url.includes('filter[year]=2026') && url.includes('filter[season]=Fall')) {
            // Estrenos de la temporada (con sus recursos para saber el ID de AniList)
            anime = [
                {
                    year: 2026,
                    season: 'Fall',
                    resources: [{ site: 'AniList', external_id: 161645 }],
                    animethemes: [
                        theme('OP', 1, 'Hana ni Natte', 'https://v.example/K-OP1.webm'),
                        theme('OP', 2, 'Ai wa Kusuri (TV Size)', 'https://v.example/K-OP2.webm'),
                        theme('ED', 1, 'Aikotoba', 'https://v.example/K-ED1.webm')
                    ]
                }
            ];
        } else if (url.includes('external_id]=21')) {
            anime = [{ animethemes: [theme('OP', 27, 'Dear Sunrise', 'https://v.example/OP-OP27.webm')] }];
        } else if (url.includes('external_id]=235')) {
            anime = [{ animethemes: [theme('ED', 76, 'Ai de Zenbu', 'https://v.example/C-ED76.webm')] }];
        }
        r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ anime }) });
    });
    await context.addInitScript(() => {
        try {
            localStorage.setItem('otaku_hub_access_key', 'k');
        } catch (e) {}
    });

    await page.goto('http://localhost:8784/#/opening-ranker');
    await page.waitForSelector('#rankerSeasonYear option', { state: 'attached' });
    const defaults = await page.evaluate(() => ({
        season: document.getElementById('rankerSeason').value,
        year: document.getElementById('rankerSeasonYear').value,
        expected: currentSeason()
    }));
    check(
        'Por defecto propone la temporada actual',
        defaults.season === defaults.expected.key && Number(defaults.year) === defaults.expected.year,
        `${defaults.season} ${defaults.year}`
    );
    check('Openings seleccionado por defecto', await page.isChecked('input[name="rankerKind"][value="OP"]'));

    // ===== Openings de Otoño 2026 =====
    await page.selectOption('#rankerSeason', 'fall');
    await page.selectOption('#rankerSeasonYear', '2026');
    await page.click('#btn-ranker-season');
    await page.waitForSelector('#step-2.active', { timeout: 20000 });
    check(
        'Lee el JSON de la temporada en Anison Charts',
        anisonRequests.some(u => u === 'https://anisonpreviews.com/data/season/fall-2026.json'),
        anisonRequests.join(' ')
    );
    const labels = await page.$$eval('#discard-list .ranker-title', e => e.map(x => x.textContent.trim()));
    check(
        'Solo los OP de "Anime" y "Ongoing" (sin ED, TM, películas, especiales ni insert songs)',
        labels.join('|') === 'Kusuriya no Hitorigoto — OP1|Kusuriya no Hitorigoto — OP2|Anime Nuevo — OP1|One Piece — OP27En emisión',
        labels.join(' | ')
    );
    const items = await page.evaluate(() => state.items.map(i => ({ label: i.label, video: i.video, song: i.song, ongoing: !!i.ongoing })));
    check(
        'Vídeo de AnimeThemes por título de canción (también con "(TV Size)")',
        items[0].video === 'https://v.example/K-OP1.webm' && items[1].video === 'https://v.example/K-OP2.webm',
        JSON.stringify(items.slice(0, 2).map(i => i.video))
    );
    check(
        'Los estrenos se piden de golpe a AnimeThemes; las series en emisión, por su ID',
        themesRequests.filter(u => u.includes('filter[season]=Fall')).length === 1 &&
            themesRequests.some(u => u.includes('external_id]=21')) &&
            !themesRequests.some(u => u.includes('external_id]=161645')),
        themesRequests.length + ' peticiones'
    );
    check('Serie en emisión con su vídeo y marcada', items[3].video === 'https://v.example/OP-OP27.webm' && items[3].ongoing);
    check(
        'Sin vídeo: busca en YouTube con anime, canción y artista',
        (await page.getAttribute('#discard-list .ranker-card >> nth=2 >> a', 'href')).includes(
            'search_query=' + encodeURIComponent('Anime Nuevo Canción Sin Vídeo Grupo X')
        )
    );
    check(
        'Indica la temporada y el total',
        (await page.textContent('#ranker-discard-count')).includes('Otoño 2026: 4 de 4 openings'),
        await page.textContent('#ranker-discard-count')
    );
    await page.screenshot({ path: `${SHOTS}/4a-ranker-temporada.png` });

    // ===== Endings =====
    await page.evaluate(() => goToStep(1));
    await page.check('input[name="rankerKind"][value="ED"]');
    check('El botón manual habla de endings', (await page.textContent('#btn-start-ranker')).includes('endings'));
    await page.click('#btn-ranker-season');
    await page.waitForSelector('#step-2.active', { timeout: 20000 });
    const edLabels = await page.$$eval('#discard-list .ranker-title', e => e.map(x => x.textContent.trim()));
    check(
        'Con "Endings" carga solo los ED (estrenos y en emisión)',
        edLabels.join('|') === 'Kusuriya no Hitorigoto — ED1|Meitantei Conan — ED76En emisión',
        edLabels.join(' | ')
    );
    check(
        'Vídeos de los ED',
        JSON.stringify(await page.evaluate(() => state.items.map(i => i.video))) ===
            JSON.stringify(['https://v.example/K-ED1.webm', 'https://v.example/C-ED76.webm'])
    );
    await page.evaluate(() => {
        state.items.forEach(i => (i.stars = 3));
        startDuels();
    });
    await page.waitForSelector('.ranker-question');
    check('Los duelos preguntan por endings', (await page.textContent('.ranker-question')) === '¿Qué ending es mejor?');
    check('El tipo elegido se recuerda', await page.evaluate(() => JSON.parse(localStorage.getItem('ranker_data_v2')).kind === 'ED'));

    // ===== AnimeThemes caído: se cargan igual =====
    animethemesDown = true;
    const before = themesRequests.length;
    await page.evaluate(() => goToStep(1));
    await page.check('input[name="rankerKind"][value="OP"]');
    await page.click('#btn-ranker-season');
    await page.waitForSelector('#step-2.active', { timeout: 20000 });
    check(
        'Sin AnimeThemes: se cargan igual, sin vídeo, y avisa de YouTube',
        (await page.evaluate(() => state.items.length === 4 && state.items.every(i => !i.video))) &&
            (await page.textContent('#toastRegion')).includes('YouTube')
    );
    check(
        'Sin AnimeThemes no insiste serie a serie',
        themesRequests.length - before === 1 && !themesRequests.slice(before).some(u => u.includes('external_id')),
        `${themesRequests.length - before} peticiones`
    );

    // ===== Temporada sin datos =====
    await page.evaluate(() => goToStep(1));
    await page.selectOption('#rankerSeasonYear', '1990');
    await page.click('#btn-ranker-season');
    await page.waitForTimeout(500);
    check(
        'Temporada sin datos: avisa y se queda en el paso 1',
        (await page.textContent('#toastRegion')).includes('no tiene datos') && (await page.isVisible('#step-1.active'))
    );
    await page.screenshot({ path: `${SHOTS}/4a-ranker-paso1.png` });

    // ===== Exportar el resultado a Google Sheets =====
    await page.evaluate(() => {
        state = emptyRankerState();
        state.kind = 'OP';
        state.source = 'Otoño 2026';
        state.items = [
            { id: 'a', anime: 'Fate/Zero', label: 'Fate/Zero — OP2', song: 'to the beginning', artists: 'Kalafina', keep: true, stars: 3 },
            { id: 'b', anime: 'Fate/Zero', label: 'Fate/Zero — OP1', song: 'oath sign', artists: 'LiSA', keep: true, stars: 3 },
            {
                id: 'c',
                anime: 'Fate/stay night: UBW',
                label: 'Fate/stay night: UBW — OP1',
                song: 'Brave Shine',
                artists: 'Aimer',
                keep: true,
                stars: 3
            }
        ];
        startDuels();
        // Orden final: c, a, b
        const order = ['c', 'a', 'b'];
        let guard = 0;
        while (state.current && guard++ < 20) {
            const cur = state.current;
            const other = state.sorted[cur.tier][Math.floor((cur.lo + cur.hi) / 2)];
            vote(order.indexOf(cur.id) < order.indexOf(other));
        }
        goToStep(4);
    });
    await page.waitForSelector('#btn-ranker-export');
    check('Al terminar aparece "Exportar a Google Sheets"', await page.isVisible('#btn-ranker-export'));

    // Apps Script antiguo (v5): avisa de actualizar y no envía nada
    serverVersion = 5;
    await page.reload();
    await page.waitForSelector('#btn-ranker-export');
    await page.click('#btn-ranker-export');
    await page.waitForTimeout(400);
    check(
        'Con Apps Script v5 pide actualizar a la v6 y no envía nada',
        (await page.textContent('#toastRegion')).includes('versión 6') && exportPosts.length === 0
    );

    // Apps Script v6 (la versión del servidor se lee al cargar la app)
    serverVersion = 6;
    await page.reload();
    await page.waitForSelector('#btn-ranker-export');
    await page.click('#btn-ranker-export');
    await page.waitForSelector('.ranker-exported a');
    const sent = exportPosts[0] || {};
    check(
        'Envía el ranking en orden con anime, canción y artista',
        JSON.stringify(sent.rows) ===
            JSON.stringify([
                { anime: 'Fate/stay night: UBW', song: 'Brave Shine', artists: 'Aimer' },
                { anime: 'Fate/Zero', song: 'to the beginning', artists: 'Kalafina' },
                { anime: 'Fate/Zero', song: 'oath sign', artists: 'LiSA' }
            ]),
        JSON.stringify(sent.rows)
    );
    check(
        'El archivo se llama con el tipo, la temporada y la fecha',
        /^OTAKU HUB · Ranking de openings · Otoño 2026 · \d{4}-\d{2}-\d{2}$/.test(sent.title || ''),
        sent.title
    );
    check(
        'Deja el enlace al archivo de Drive (y lo recuerda)',
        (await page.getAttribute('.ranker-exported a', 'href')) === 'https://docs.google.com/spreadsheets/d/ABC' &&
            (await page.evaluate(() => JSON.parse(localStorage.getItem('ranker_data_v2')).exported.url)) ===
                'https://docs.google.com/spreadsheets/d/ABC'
    );
    await page.screenshot({ path: `${SHOTS}/4a-ranker-exportado.png` });

    console.log(results.join('\n'));
    await browser.close();
    server.close();
})().catch(e => {
    console.error(e);
    console.log(results.join('\n'));
    server.close();
    process.exit(1);
});
