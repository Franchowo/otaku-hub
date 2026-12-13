// Ranker: descargar los vídeos del ranking terminado.
// 1) Chrome/Edge: se elige una carpeta y se guardan ahí, numerados.
// 2) Plan B (sin selector de carpeta o AnimeThemes bloquea): scripts y lista.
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
    .listen(8785);
const results = [];
const check = (n, c, x = '') => results.push(`${c ? '✅' : '❌'} ${n}${x ? ' — ' + x : ''}`);

// Selector de carpeta simulado: guarda lo escrito en window.__written.
const FAKE_PICKER = () => {
    window.__written = {};
    window.__pickerCalls = 0;
    window.showDirectoryPicker = async () => {
        window.__pickerCalls++;
        if (window.__pickerAbort) throw new DOMException('Cancelado', 'AbortError');
        return {
            name: 'OPs Otoño 2026',
            getFileHandle: async name => ({
                createWritable: async () => {
                    const chunks = [];
                    return new WritableStream({
                        write(c) {
                            chunks.push(...c);
                        },
                        close() {
                            window.__written[name] = String.fromCharCode(...chunks);
                        }
                    });
                }
            })
        };
    };
};

// Ranking terminado: 3 con vídeo (uno .mp4) y 1 solo con YouTube.
const FINISHED = () => {
    state = emptyRankerState();
    state.kind = 'OP';
    state.source = 'Otoño 2026';
    state.items = [
        {
            id: 'a',
            anime: 'Fate/stay night: UBW',
            slug: 'OP1',
            label: 'x',
            song: 'Brave Shine',
            artists: 'Aimer',
            video: 'https://v.example/UBW-OP1.webm',
            download: 'https://v.example/UBW-OP1-NCBD1080.webm',
            keep: true,
            stars: 3
        },
        { id: 'b', anime: 'Solo YouTube', slug: 'OP1', label: 'x', song: 'Sin Vídeo', keep: true, stars: 3 },
        {
            id: 'c',
            anime: "JoJo's Bizarre Adventure",
            slug: 'OP2',
            label: 'x',
            song: 'Bloody Stream',
            video: 'https://v.example/JoJo-OP2.webm',
            keep: true,
            stars: 3
        },
        {
            id: 'd',
            anime: 'Frieren',
            slug: 'OP1',
            label: 'x',
            song: 'Yuusha',
            video: 'https://v.example/Frieren-OP1.mp4?x=1',
            keep: true,
            stars: 3
        }
    ];
    state.result = ['a', 'b', 'c', 'd'];
    state.step = 3;
    save();
    goToStep(3);
};

async function newPage(browser, { picker = true, videos = 'ok' } = {}) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    const page = await context.newPage();
    page.on('pageerror', e => results.push(`⚠️ pageerror: ${e.message}`));
    await context.route(/cdnjs|fonts\./, r => r.fulfill({ status: 200, body: '' }));
    await context.route(/script\.google\.com/, r => {
        const u = new URL(r.request().url());
        const cb = u.searchParams.get('callback');
        r.fulfill({
            status: 200,
            contentType: 'text/javascript',
            body: `${cb}(${JSON.stringify({ status: 'success', auth: 'ok', data: [] })})`
        });
    });
    const videoRequests = [];
    await context.route(/v\.example/, r => {
        videoRequests.push(r.request().url());
        if (videos === 'blocked') return r.abort('failed');
        const name = new URL(r.request().url()).pathname.slice(1);
        r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'video/webm', body: `VIDEO:${name}` });
    });
    await context.addInitScript(() => {
        try {
            localStorage.setItem('otaku_hub_access_key', 'k');
        } catch (e) {}
    });
    if (picker) await context.addInitScript(FAKE_PICKER);
    else await context.addInitScript(() => delete window.showDirectoryPicker);
    await page.goto('http://localhost:8785/#/opening-ranker');
    await page.waitForTimeout(500);
    await page.evaluate(FINISHED);
    await page.waitForSelector('.ranker-final-actions');
    return { context, page, videoRequests };
}

(async () => {
    const browser = await chromium.launch();

    // ===== 1) Carpeta elegida: descarga directa =====
    let { context, page, videoRequests } = await newPage(browser);
    check('Al terminar aparece "Descargar vídeos"', await page.isVisible('#btn-ranker-download'));
    await page.click('#btn-ranker-download');
    await page.waitForFunction(() => Object.keys(window.__written).length === 3, null, { timeout: 10000 });
    const written = await page.evaluate(() => window.__written);
    const names = Object.keys(written).sort();
    check(
        'Nombres con la posición del ranking, anime, número y canción (sin caracteres prohibidos)',
        JSON.stringify(names) ===
            JSON.stringify([
                '01 - Fate stay night UBW - OP1 - Brave Shine.webm',
                "03 - JoJo's Bizarre Adventure - OP2 - Bloody Stream.webm",
                '04 - Frieren - OP1 - Yuusha.mp4'
            ]),
        names.join(' | ')
    );
    check(
        'Guarda el contenido de cada vídeo (la versión sin créditos si la hay)',
        written['01 - Fate stay night UBW - OP1 - Brave Shine.webm'] === 'VIDEO:UBW-OP1-NCBD1080.webm' &&
            written['04 - Frieren - OP1 - Yuusha.mp4'] === 'VIDEO:Frieren-OP1.mp4'
    );
    check('No intenta descargar lo que solo tiene YouTube', videoRequests.length === 3);
    await page.waitForTimeout(200);
    const toastText = await page.textContent('#toastRegion');
    check(
        'Avisa de cuántos se guardaron y de los que solo están en YouTube',
        toastText.includes('3 vídeos guardados') &&
            toastText.includes('OPs Otoño 2026') &&
            toastText.includes('1 sin vídeo de AnimeThemes'),
        toastText.replace(/\s+/g, ' ').slice(0, 160)
    );
    const rest = await page.textContent('#ranker-video-fallback');
    check(
        'El que no tiene vídeo de AnimeThemes: script solo para ese, a la misma carpeta, con sitio para su enlace',
        rest.includes('Faltan 1') &&
            rest.includes('"OPs Otoño 2026"') &&
            (await page.$$('#ranker-video-fallback .ranker-link input')).length === 1
    );
    const restPs1 = await page.evaluate(() => buildVideoScript('ps1'));
    check(
        'Ese script no vuelve a bajar los de AnimeThemes ni busca en YouTube a ciegas: lo apunta en «faltan»',
        !restPs1.includes('Invoke-WebRequest -UseBasicParsing -Uri') &&
            !restPs1.includes('ytsearch') &&
            /if \(Ya-Esta '02' '02 - [^']+'\) \{ Write-Host " {3}Ya está" \} else \{ \[void\]\$Faltan\.Add\('#2 /.test(restPs1) &&
            restPs1.includes('Pega en la app el enlace de YouTube'),
        restPs1
            .split('\r\n')
            .filter(l => l.includes("Ya-Esta '02'"))
            .join('')
    );
    await page.fill('#ranker-video-fallback .ranker-link input', 'https://youtu.be/xyz');
    await page.dispatchEvent('#ranker-video-fallback .ranker-link input', 'change');
    const linkPs1 = await page.evaluate(() => buildVideoScript('ps1'));
    check(
        'Con su enlace pegado, ese puesto se baja de YouTube (si aún no está en la carpeta)',
        linkPs1.includes(
            "if (Ya-Esta '02' '02 - Solo YouTube - OP1 - Sin Vídeo') { Write-Host \"   Ya está\" } else { if (Get-Command yt-dlp"
        ) &&
            linkPs1.includes("-o (Join-Path $dir '02 - Solo YouTube - OP1 - Sin Vídeo.%(ext)s') 'https://youtu.be/xyz'") &&
            linkPs1.includes('winget install --id yt-dlp.yt-dlp -e')
    );
    await page.evaluate(() => {
        state.items.forEach(i => delete i.videoLink);
    });
    await page.evaluate(() => {
        rankerVideoFallback = null;
        renderDuel();
    });

    // Cancelar el selector no hace nada
    await page.evaluate(() => {
        window.__pickerAbort = true;
    });
    const before = videoRequests.length;
    await page.click('#btn-ranker-download');
    await page.waitForTimeout(300);
    check(
        'Cancelar el selector de carpeta no descarga ni ofrece el plan B',
        videoRequests.length === before && !(await page.$('#ranker-video-fallback'))
    );
    await context.close();

    // ===== 2) AnimeThemes bloquea la descarga desde la app =====
    ({ context, page, videoRequests } = await newPage(browser, { videos: 'blocked' }));
    await page.click('#btn-ranker-download');
    await page.waitForSelector('#ranker-video-fallback');
    check(
        'Si AnimeThemes bloquea, ofrece el plan B y explica por qué',
        (await page.textContent('#ranker-video-fallback')).includes('AnimeThemes no permite') && videoRequests.length === 1
    );
    check('No deja archivos a medias en la carpeta', (await page.evaluate(() => Object.keys(window.__written).length)) === 0);
    await context.close();

    // ===== 3) Navegador sin selector de carpeta: plan B directo =====
    ({ context, page } = await newPage(browser, { picker: false }));
    await page.click('#btn-ranker-download');
    await page.waitForSelector('#ranker-video-fallback');
    check(
        'Sin selector de carpeta (Firefox, Safari, móvil): plan B',
        (await page.textContent('#ranker-video-fallback')).includes('Chrome o Edge')
    );
    await page.screenshot({ path: `${SHOTS}/4a-ranker-plan-b.png`, fullPage: true });

    const grab = async label => {
        const [download] = await Promise.all([page.waitForEvent('download'), page.click(`#ranker-video-fallback >> text=${label}`)]);
        const file = await download.path();
        return { name: download.suggestedFilename(), text: fs.readFileSync(file, 'utf8') };
    };
    const cmd = await grab('Script para Windows');
    check(
        'Script de Windows: .bat de doble clic que lanza PowerShell sin el bloqueo de scripts y se ejecuta a sí mismo',
        cmd.name === 'descargar-videos.bat' &&
            cmd.text.startsWith(
                '<# : OTAKU HUB\r\n@echo off\r\nset "OTAKU_SCRIPT=%~f0"\r\npowershell -NoProfile -ExecutionPolicy Bypass'
            ) &&
            cmd.text.includes('\r\nexit /b\r\n#>\r\n') &&
            ![...cmd.text.slice(0, cmd.text.indexOf('#>'))].some(c => c.charCodeAt(0) > 127) &&
            cmd.text.includes("$dir = Join-Path $base 'Ranking de openings - Otoño 2026'") &&
            (cmd.text.match(/Invoke-WebRequest/g) || []).length === 3 &&
            !cmd.text.includes('yt-dlp --no-playlist') &&
            cmd.text.includes('Read-Host'),
        cmd.text.slice(0, 200)
    );
    check(
        "Script de Windows: comillas escapadas (JoJo's) y salta los puestos que ya están",
        cmd.text.includes("-OutFile (Join-Path $dir '03 - JoJo''s Bizarre Adventure - OP2 - Bloody Stream.webm')") &&
            cmd.text.includes("if (Ya-Esta '03' '03 - JoJo''s Bizarre Adventure - OP2 - Bloody Stream')")
    );
    const ps1 = await grab('la versión .ps1');
    check(
        'Versión .ps1 (por si el .bat no se abre): con BOM y el mismo contenido',
        ps1.name === 'descargar-videos.ps1' &&
            ps1.text.charCodeAt(0) === 0xfeff &&
            ps1.text.slice(1) === cmd.text.slice(cmd.text.indexOf('#>\r\n') + 4)
    );
    const sh = await grab('Script para Mac / Linux');
    check(
        'Script de Mac/Linux: curl por vídeo en la carpeta del ranking, comillas escapadas',
        sh.name === 'descargar-videos.sh' &&
            sh.text.startsWith('#!/bin/sh') &&
            (sh.text.match(/curl -L --fail/g) || []).length === 3 &&
            sh.text.includes("-o 'Ranking de openings - Otoño 2026/03 - JoJo'\\''s Bizarre Adventure - OP2 - Bloody Stream.webm'"),
        sh.text.split('\n').slice(0, 6).join(' / ')
    );
    const txt = await grab('Lista de enlaces');
    check(
        'Lista de enlaces: uno por línea, en el orden del ranking',
        txt.name === 'enlaces-videos.txt' &&
            txt.text ===
                'https://v.example/UBW-OP1-NCBD1080.webm\nhttps://v.example/JoJo-OP2.webm\nhttps://v.example/Frieren-OP1.mp4?x=1\n',
        JSON.stringify(txt.text)
    );

    // El script de Mac/Linux funciona de verdad con sh (curl apuntando a un servidor local).
    const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'otaku-sh-'));
    const runnable = sh.text
        .replace(/https:\/\/v\.example\/[^']+/g, 'http://localhost:8785/index.html')
        .replace(/curl -L --fail/g, "curl -sS --noproxy '*' -L --fail")
        .replace(/^.*yt-dlp.*$/gm, ''); // sin yt-dlp aquí: solo se prueban los de AnimeThemes
    fs.writeFileSync(path.join(tmp, 'descargar-videos.sh'), runnable);
    const { execFileSync } = require('child_process');
    let shOk = false,
        again = '',
        changed = '',
        changedOk = false;
    const runSh = () =>
        new Promise((resolve, reject) => {
            require('child_process').execFile('sh', [path.join(tmp, 'descargar-videos.sh')], (err, out) =>
                err ? reject(err) : resolve(out)
            );
        });
    try {
        const first = await runSh();
        const outDir = path.join(tmp, 'Ranking de openings - Otoño 2026');
        shOk =
            fs.readdirSync(outDir).length === 3 &&
            fs.existsSync(path.join(outDir, "03 - JoJo's Bizarre Adventure - OP2 - Bloody Stream.webm")) &&
            first.includes('Faltan:\n   #2 ');
        again = await runSh();
        // Un vídeo de otro opening en el puesto 3 (elegido antes): se aparta y se baja el bueno.
        const good = "03 - JoJo's Bizarre Adventure - OP2 - Bloody Stream.webm";
        fs.renameSync(path.join(outDir, good), path.join(outDir, "03 - JoJo's Bizarre Adventure - OP1 - Sono Chi no Sadame.webm"));
        changed = await runSh();
        changedOk =
            fs.existsSync(path.join(outDir, good)) &&
            fs.existsSync(path.join(outDir, 'cambiados', "03 - JoJo's Bizarre Adventure - OP1 - Sono Chi no Sadame.webm")) &&
            fs.readdirSync(outDir).filter(f => f.startsWith('03 - ')).length === 1 &&
            (changed.match(/Ya está/g) || []).length === 2;
    } catch (e) {
        results.push(`❌ sh: ${e.message}`);
    }
    check('El script de Mac/Linux se ejecuta, crea los 3 archivos con sus nombres y dice cuál falta', shOk);
    check(
        'Al ejecutarlo otra vez no repite los que ya están',
        (again.match(/Ya está/g) || []).length === 3 && again.includes('Faltan:\n   #2 '),
        again.replace(/\n/g, ' / ')
    );
    check(
        'Si en un puesto hay un vídeo de otro opening, lo aparta a «cambiados» y baja el elegido',
        changedOk,
        changed.replace(/\n/g, ' / ')
    );
    execFileSync('rm', ['-rf', tmp]);
    await context.close();

    // ===== 4) Elección del vídeo de AnimeThemes =====
    ({ context, page } = await newPage(browser));
    const picked = await page.evaluate(() =>
        parseAnimeThemes(
            {
                animethemes: [
                    {
                        type: 'OP',
                        sequence: 1,
                        slug: 'OP1',
                        animethemeentries: [
                            {
                                videos: [
                                    { link: 'https://v/A-OP1.webm', resolution: 720, nc: false, overlap: 'None' },
                                    { link: 'https://v/A-OP1-NCBD1080.webm', resolution: 1080, nc: true, overlap: 'None' },
                                    { link: 'https://v/A-OP1-NC.webm', resolution: 480, nc: true, overlap: 'Over' }
                                ]
                            }
                        ]
                    },
                    {
                        type: 'OP',
                        sequence: 2,
                        slug: 'OP2',
                        animethemeentries: [{ videos: [{ link: 'https://v/A-OP2.webm', resolution: 720, nc: false }] }]
                    }
                ]
            },
            'OP'
        )
    );
    check(
        'Escuchar usa el vídeo más ligero (≥480p); descargar, el sin créditos de más calidad (o el único que haya)',
        picked[0].video === 'https://v/A-OP1-NC.webm' &&
            picked[0].download === 'https://v/A-OP1-NCBD1080.webm' &&
            picked[1].download === 'https://v/A-OP2.webm',
        JSON.stringify(picked.map(p => [p.video, p.download]))
    );
    await context.close();

    // ===== 5) Sin ningún vídeo de AnimeThemes: todo con yt-dlp =====
    ({ context, page } = await newPage(browser));
    await page.evaluate(() => {
        state.items.forEach(i => {
            delete i.video;
            delete i.download;
        });
        state.items[2].videoLink = 'https://www.youtube.com/watch?v=abc123';
        renderDuel();
    });
    await page.click('#btn-ranker-download');
    await page.waitForSelector('#ranker-video-fallback');
    const allYt = await page.evaluate(() => buildVideoScript('sh'));
    check(
        'Sin vídeos de AnimeThemes: solo baja de YouTube el que tiene enlace pegado; el resto, a «faltan»',
        (allYt.match(/yt-dlp --no-playlist/g) || []).length === 1 &&
            (allYt.match(/; else falta '#/g) || []).length === 3 &&
            allYt.includes("'https://www.youtube.com/watch?v=abc123'") &&
            (await page.$$('#ranker-video-fallback .ranker-link input')).length === 4
    );
    const web = await page.evaluate(() => {
        state.season = { season: 'fall', year: 2026 };
        state.items[0].anilistId = 1111; // sin vídeo y con ID: prueba antes la web de AnimeThemes
        state.items[1].anilistId = 2222;
        state.items[1].slug = 'ED2';
        return { ps1: buildVideoScript('ps1'), sh: buildVideoScript('sh') };
    });
    check(
        'Windows: lo que tiene ID de AniList se busca en la web de AnimeThemes (temporada y la anterior) y, si no, a «faltan»',
        web.ps1.includes("$Temporadas = @('2026/fall', '2026/summer')") &&
            web.ps1.includes('function AT-Web(') &&
            web.ps1.includes(
                "AT-Web 1111 'OP' 1 'Brave Shine' 'fatestay_night_ubw' (Join-Path $dir '1 - Fate stay night UBW - OP1 - Brave Shine.webm')".replace(
                    "'1 - ",
                    "'01 - "
                )
            ) &&
            web.ps1.includes("AT-Web 2222 'ED' 2 'Sin Vídeo' 'solo_youtube'") &&
            /\$r = AT-Web 1111[^\n]+\.webm'\); if \(\$r -ne \$true\) \{ \[void\]\$Faltan\.Add\('#1 [^']+ — ' \+ \$r\) \}/.test(web.ps1),
        web.ps1
            .split('\r\n')
            .filter(l => l.includes('AT-Web '))
            .slice(0, 2)
            .join(' || ')
            .slice(0, 400)
    );
    check(
        'Cada puesto que falta dice por qué (página rota por la caída de la API, no lo tiene, no tiene ese OP…)',
        web.ps1.includes("return 'su página de AnimeThemes ya no carga (su API está caída)'") &&
            web.ps1.includes("return 'AnimeThemes no tiene este anime'") &&
            web.ps1.includes("return ('AnimeThemes tiene el anime, pero no este ' + $Tipo") &&
            web.ps1.includes('if ((AT-Codigo $_) -eq 404 -or $i -ge 3) { throw }') &&
            web.ps1.includes('páginas de AnimeThemes no cargaron porque su API está caída') &&
            web.ps1.includes(' — sin ID de AniList, no se puede buscar en AnimeThemes') &&
            web.sh.includes(' — la app no tiene su vídeo de AnimeThemes')
    );
    check(
        'Con el enlace de YouTube pegado a mano no se busca en AnimeThemes; el script de Mac no cambia',
        !web.ps1.includes('AT-Web 0 ') && !/AT-Web \d+ [^\n]+JoJo/.test(web.ps1) && !web.sh.includes('AT-Web')
    );
    check('Rechaza enlaces que no son de YouTube', (await page.evaluate(() => youtubeLink('https://evil.example/x'))) === '');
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
