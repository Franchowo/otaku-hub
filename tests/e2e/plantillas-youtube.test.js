// Plantillas para YouTube: CSV del ranking → una imagen 1920×1080 transparente por puesto.
const { chromium } = require('playwright');
const http = require('http'),
    fs = require('fs'),
    os = require('os'),
    path = require('path'),
    { execFileSync } = require('child_process');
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
                '.woff2': 'font/woff2'
            };
            res.writeHead(200, { 'Content-Type': t[path.extname(p)] || 'application/octet-stream' });
            res.end(d);
        });
    })
    .listen(8786);
const results = [];
const check = (n, c, x = '') => results.push(`${c ? '✅' : '❌'} ${n}${x ? ' — ' + x : ''}`);
const cors = { 'Access-Control-Allow-Origin': '*' };

// Como lo descarga Google Sheets: comillas dobles escapadas en "Song".
const CSV = [
    '#,Anime,Song',
    '1,Jigokuraku 2nd Season,"""Kasukana Hana"" by Tatsuya Kitani feat. BABYMETAL"',
    '2,Fate/Zero,"""Brave Shine"" by Aimer"',
    '3,Anime Fantasma,'
].join('\r\n');
const CSV_NAME = 'OTAKU HUB · Ranking de openings · Invierno 2026 · 2026-12-06 - Ranking.csv';
const MEDIA = {
    'Jigokuraku 2nd Season': {
        id: 1,
        episodes: 12,
        season: 'WINTER',
        seasonYear: 2026,
        coverImage: { extraLarge: 'https://s4.anilist.co/file/cover-jigoku.png' },
        studios: { nodes: [{ name: 'MAPPA' }] }
    },
    'Fate/Zero': {
        id: 2,
        episodes: null,
        season: 'FALL',
        seasonYear: 2011,
        coverImage: { extraLarge: 'https://s4.anilist.co/file/cover-fz.png' },
        studios: { nodes: [{ name: 'ufotable' }, { name: 'A-1 Pictures' }] }
    }
};
const COVER = fs.readFileSync(path.join(ROOT, 'assets/icons/icon-512.png'));

const FAKE_PICKER = () => {
    window.__written = {};
    window.showDirectoryPicker = async () => ({
        name: 'Plantillas',
        getFileHandle: async name => ({
            createWritable: async () => ({
                write: async blob => {
                    const b = new Uint8Array(await blob.arrayBuffer());
                    window.__written[name] = Array.from(b.slice(0, 8));
                },
                close: async () => {}
            })
        })
    });
};

async function setup(browser, { picker }) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    const page = await context.newPage();
    page.on('pageerror', e => results.push(`⚠️ pageerror: ${e.message}`));
    await context.route(/cdnjs|fonts\.(googleapis|gstatic)/, r => r.fulfill({ status: 200, body: '' }));
    await context.route(/script\.google\.com/, r => {
        const u = new URL(r.request().url());
        const cb = u.searchParams.get('callback');
        r.fulfill({
            status: 200,
            contentType: 'text/javascript',
            body: `${cb}(${JSON.stringify({ status: 'success', auth: 'ok', data: [] })})`
        });
    });
    const anilist = [];
    await context.route(/graphql\.anilist/, r => {
        const { query, variables } = JSON.parse(r.request().postData());
        anilist.push(query);
        const data = {};
        Object.keys(variables).forEach((k, i) => {
            data[`q${i}`] = { media: MEDIA[variables[k]] ? [MEDIA[variables[k]]] : [] };
        });
        r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ data }) });
    });
    await context.route(/s4\.anilist\.co/, r => r.fulfill({ status: 200, headers: cors, contentType: 'image/png', body: COVER }));
    // Portadas a mano: una imagen que carga y otra que no.
    await context.route(/img-ok\.example/, r => r.fulfill({ status: 200, headers: cors, contentType: 'image/png', body: COVER }));
    await context.route(/img-rota\.example/, r => r.fulfill({ status: 404, body: '' }));
    await context.addInitScript(() => {
        try {
            localStorage.setItem('otaku_hub_access_key', 'k');
        } catch (e) {}
    });
    if (picker) await context.addInitScript(FAKE_PICKER);
    else await context.addInitScript(() => delete window.showDirectoryPicker);
    await page.goto('http://localhost:8786/#/plantillas');
    await page.waitForSelector('#plantillasView.active');
    return { context, page, anilist };
}

(async () => {
    const browser = await chromium.launch();
    let { context, page, anilist } = await setup(browser, { picker: true });
    check('La sección "Plantillas" está en Rankings', (await page.textContent('#subNav')).includes('Plantillas'));

    await page.setInputFiles('#plantillasCsv', { name: CSV_NAME, mimeType: 'text/csv', buffer: Buffer.from(CSV) });
    await page.waitForFunction(() => /listas|sin datos/.test(document.getElementById('plantillasStatus').textContent), null, {
        timeout: 15000
    });
    const rows = await page.evaluate(() => plantillas.rows);
    check(
        'Lee el CSV de Google Sheets (comillas escapadas en Song)',
        rows.length === 3 && rows[0].song === '"Kasukana Hana" by Tatsuya Kitani feat. BABYMETAL' && rows[2].song === '',
        JSON.stringify(rows.map(r => r.song))
    );
    check(
        'Deduce la plantilla y el año por el nombre del archivo (Invierno 2026)',
        (await page.evaluate(() => [plantillas.template, plantillas.year].join(' '))) === 'winter 2026' &&
            (await page.inputValue('#plantillasTemplate')) === 'winter'
    );
    check(
        'Pide a AniList episodios, estudios principales, temporada y portada',
        anilist.some(q => q.includes('episodes') && q.includes('studios(isMain: true)') && q.includes('extraLarge'))
    );
    check(
        'Estudio y episodios de AniList (varios estudios separados por ",")',
        rows[0].studio === 'MAPPA' && rows[0].episodes === '12' && rows[1].studio === 'ufotable, A-1 Pictures' && rows[1].episodes === '',
        JSON.stringify(rows.map(r => [r.studio, r.episodes]))
    );
    const lines = await page.evaluate(() => plantillas.rows.map(r => plantillaCardLines(r)));
    check(
        'Ficha: TÍTULO, STUDIO y EPISODES en mayúsculas; UNKNOWN si no se sabe',
        JSON.stringify(lines[0]) ===
            JSON.stringify({ title: 'JIGOKURAKU 2ND SEASON', studio: 'STUDIO: MAPPA', episodes: 'EPISODES: 12' }) &&
            lines[1].episodes === 'EPISODES: UNKNOWN' &&
            lines[2].studio === 'STUDIO: UNKNOWN',
        JSON.stringify(lines)
    );
    check('Avisa de los que no están en AniList', (await page.textContent('#plantillasList')).includes('Sin datos de AniList'));
    check(
        'Temporada: la de la plantilla elegida (WINTER 2026)',
        (await page.evaluate(() => plantillas.rows.map(r => plantillaSeasonLabel(r)).join('|'))) === 'WINTER 2026|WINTER 2026|WINTER 2026'
    );
    check('Fuente Barlow cargada', await page.evaluate(() => document.fonts.check('700 40px Barlow')));

    // Imagen final a tamaño real: píxeles clave
    const px = await page.evaluate(async () => {
        const c = await drawPlantilla(document.createElement('canvas'), plantillas.rows[0], 1);
        const ctx = c.getContext('2d');
        const at = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data);
        const whiteIn = (x, y, w, h) => {
            const d = ctx.getImageData(x, y, w, h).data;
            let n = 0;
            for (let i = 0; i < d.length; i += 4) if (d[i] > 240 && d[i + 1] > 240 && d[i + 2] > 240 && d[i + 3] > 240) n++;
            return n;
        };
        return {
            size: [c.width, c.height],
            border: at(10, 10),
            hole: at(900, 450),
            cover: at(178, 830),
            posText: whiteIn(93, 92, 180, 180),
            songText: whiteIn(309, 92, 1133, 47),
            seasonText: whiteIn(1485, 92, 345, 75),
            cardText: whiteIn(400, 762, 1041, 225),
            png: c.toDataURL('image/png')
        };
    });
    fs.writeFileSync(path.join(SHOTS, 'plantilla-winter-1.png'), Buffer.from(px.png.split(',')[1], 'base64'));
    check('1920×1080', px.size.join('x') === '1920x1080');
    check('Usa la plantilla azul de invierno', JSON.stringify(px.border) === JSON.stringify([0, 151, 178, 255]), JSON.stringify(px.border));
    check('El interior sigue transparente (para el vídeo de fondo)', px.hole[3] === 0, JSON.stringify(px.hole));
    check(
        'La portada tapa el marco rojo',
        JSON.stringify(px.cover) !== JSON.stringify([255, 49, 49, 255]) && px.cover[3] === 255,
        JSON.stringify(px.cover)
    );
    check(
        'Hay texto en puesto, canción, temporada y ficha',
        px.posText > 300 && px.songText > 300 && px.seasonText > 300 && px.cardText > 1000,
        `${px.posText}/${px.songText}/${px.seasonText}/${px.cardText}`
    );

    // Plantilla general: la temporada de cada anime (AniList) y editable
    await page.selectOption('#plantillasTemplate', 'general');
    check('Con la general el año no se usa', await page.isDisabled('#plantillasYear'));
    check(
        'General: temporada de cada anime según AniList',
        (await page.evaluate(() => plantillas.rows.map(r => plantillaSeasonLabel(r)).join('|'))) === 'WINTER 2026|FALL 2011|'
    );
    await page.fill('.plantilla-item[data-index="1"] input >> nth=3', '25');
    await page.press('.plantilla-item[data-index="1"] input >> nth=3', 'Tab');
    check(
        'Los datos se pueden corregir a mano y se recuerdan',
        (await page.evaluate(() => JSON.parse(localStorage.getItem('plantillas_youtube_v1')).rows[1].episodes)) === '25'
    );
    const generalPx = await page.evaluate(async () => {
        const c = await drawPlantilla(document.createElement('canvas'), plantillas.rows[0], 1);
        return Array.from(c.getContext('2d').getImageData(10, 10, 1, 1).data);
    });
    check('Usa la plantilla negra general', JSON.stringify(generalPx) === JSON.stringify([41, 40, 45, 255]), JSON.stringify(generalPx));
    await page.screenshot({ path: `${SHOTS}/plantillas-vista.png` });

    // Todas a una carpeta
    await page.click('#btn-plantillas-download');
    await page.waitForFunction(() => Object.keys(window.__written).length === 3, null, { timeout: 20000 });
    const written = await page.evaluate(() => window.__written);
    check(
        'Descargar todas: un PNG por puesto con número y anime en el nombre',
        JSON.stringify(Object.keys(written).sort()) ===
            JSON.stringify(['01 - Jigokuraku 2nd Season.png', '02 - Fate Zero.png', '03 - Anime Fantasma.png']) &&
            Object.values(written).every(b => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47),
        Object.keys(written).join(' | ')
    );

    // CSV con punto y coma (Excel en español) y sin cabecera
    const semi = await page.evaluate(() => parseRankingCsv('1;Frieren;"""Yuusha"" by YOASOBI"\n2;Bocchi;'));
    check(
        'CSV con punto y coma y sin cabecera',
        semi.length === 2 && semi[0].anime === 'Frieren' && semi[0].song === '"Yuusha" by YOASOBI' && semi[1].pos === 2
    );
    await context.close();

    // ===== Portada a mano =====
    ({ context, page } = await setup(browser, { picker: true }));
    await page.setInputFiles('#plantillasCsv', { name: CSV_NAME, mimeType: 'text/csv', buffer: Buffer.from(CSV) });
    await page.waitForFunction(() => /listas|sin datos/.test(document.getElementById('plantillasStatus').textContent), null, {
        timeout: 15000
    });
    const urlInput = '#plantillasList .plantilla-item[data-index="2"] input[type="url"]';
    await page.fill(urlInput, 'https://img-ok.example/portada.png');
    await page.dispatchEvent(urlInput, 'change');
    await page.waitForFunction(() => plantillas.rows[2].coverOverride === 'https://img-ok.example/portada.png');
    check(
        'Portada por URL: se guarda y se usa en la plantilla (aunque no hubiera datos de AniList)',
        await page.evaluate(async () => !!(await loadPlantillaCover(plantillaCoverUrl(plantillas.rows[2]))))
    );
    await page.fill(urlInput, 'https://img-rota.example/x.png');
    await page.dispatchEvent(urlInput, 'change');
    await page
        .waitForFunction(() => /No se pudo cargar esa imagen/.test(document.body.textContent), null, { timeout: 8000 })
        .catch(() => {});
    check(
        'URL que no carga: avisa y no cambia la portada',
        (await page.evaluate(() => document.body.textContent.includes('No se pudo cargar esa imagen'))) &&
            (await page.evaluate(() => plantillas.rows[2].coverOverride)) === 'https://img-ok.example/portada.png',
        await page.evaluate(() => plantillas.rows[2].coverOverride + ' | ' + document.body.textContent.includes('No se pudo cargar'))
    );
    await page.setInputFiles('#plantillasList .plantilla-item[data-index="0"] .plantilla-cover-upload input', {
        name: 'portada.png',
        mimeType: 'image/png',
        buffer: COVER
    });
    await page.waitForFunction(() => String(plantillas.rows[0].coverOverride || '').startsWith('data:image/jpeg'));
    check(
        'Portada subida desde el ordenador: manda sobre la de AniList y se dibuja',
        await page.evaluate(async () => !!(await loadPlantillaCover(plantillaCoverUrl(plantillas.rows[0]))))
    );
    await page.click('#plantillasList .plantilla-item[data-index="0"] >> text=↺ AniList');
    check(
        '«↺ AniList» vuelve a la portada de AniList',
        await page.evaluate(() => !plantillas.rows[0].coverOverride && plantillaCoverUrl(plantillas.rows[0]) === plantillas.rows[0].cover)
    );
    await context.close();

    // Sin selector de carpeta: un ZIP
    ({ context, page } = await setup(browser, { picker: false }));
    await page.setInputFiles('#plantillasCsv', { name: CSV_NAME, mimeType: 'text/csv', buffer: Buffer.from(CSV) });
    await page.waitForFunction(() => /listas|sin datos/.test(document.getElementById('plantillasStatus').textContent), null, {
        timeout: 15000
    });
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('#btn-plantillas-download')]);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'otaku-zip-'));
    const zipPath = path.join(tmp, download.suggestedFilename());
    await download.saveAs(zipPath);
    let listing = '';
    try {
        execFileSync('unzip', ['-tq', zipPath]);
        listing = execFileSync('unzip', ['-Z1', zipPath]).toString();
    } catch (e) {
        listing = 'ERROR ' + e.message;
    }
    check(
        'Sin selector de carpeta: un ZIP válido con los 3 PNG',
        download.suggestedFilename() === 'OTAKU HUB - Ranking de openings - Invierno 2026 - 2026-12-06 - Ranking - plantillas.zip' &&
            listing.trim().split('\n').sort().join('|') === '01 - Jigokuraku 2nd Season.png|02 - Fate Zero.png|03 - Anime Fantasma.png',
        listing.trim().replace(/\n/g, ' | ')
    );
    execFileSync('rm', ['-rf', tmp]);
    await context.close();

    console.log(results.join('\n'));
    await browser.close();
    server.close();
})().catch(e => {
    console.error(e);
    console.log(results.join('\n'));
    server.close();
    process.exit(1);
});
