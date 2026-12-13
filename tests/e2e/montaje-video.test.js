// Montaje del vídeo del top: la app prepara plantillas, intro, outro y el script,
// y el script (bash y, si hay PowerShell, también el .bat) monta el vídeo con FFmpeg.
const { chromium } = require('playwright');
const http = require('http'),
    fs = require('fs'),
    os = require('os'),
    path = require('path'),
    { execFileSync, spawnSync } = require('child_process');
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
    .listen(8787);
const results = [];
const check = (n, c, x = '') => results.push(`${c ? '✅' : '❌'} ${n}${x ? ' — ' + x : ''}`);
const has = cmd => spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0;

const CSV = ['#,Anime,Song', '1,Anime Uno,"""Uno"" by A"', '2,Anime Dos,"""Dos"" by B"', '3,Anime Tres,"""Tres"" by C"'].join('\r\n');
const CSV_NAME = 'OTAKU HUB · Ranking de openings · Otoño 2026 · 2026-12-06 - Ranking.csv';

// Selector de carpeta simulado: guarda en window.__written cada archivo (base64) y su tamaño.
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
                    if (!file.endsWith('.mp4'))
                        for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
                    window.__written[prefix + file] = { size: b.length, b64: bin ? btoa(bin) : '' };
                },
                close: async () => {}
            })
        })
    });
    window.showDirectoryPicker = async () => folder('', 'OPs Otoño 2026');
};

async function setup(browser, { picker }) {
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
    // Sin AniList: las plantillas salen con UNKNOWN (no hace falta para el montaje).
    await context.route(/graphql\.anilist/, r => r.fulfill({ status: 500, body: '' }));
    await context.addInitScript(() => {
        try {
            localStorage.setItem('otaku_hub_access_key', 'k');
        } catch (e) {}
    });
    if (picker) await context.addInitScript(FAKE_PICKER);
    else await context.addInitScript(() => delete window.showDirectoryPicker);
    await page.goto('http://localhost:8787/#/plantillas');
    await page.waitForSelector('#plantillasView.active');
    await page.setInputFiles('#plantillasCsv', { name: CSV_NAME, mimeType: 'text/csv', buffer: Buffer.from(CSV) });
    await page.waitForSelector('#plantillasMontaje:not([hidden])');
    await page.waitForFunction(() => !/Buscando/.test(document.getElementById('plantillasStatus').textContent), null, { timeout: 15000 });
    return { context, page };
}

// Vídeo de prueba: imagen de test y un pitido; "fuerte" marca el tramo más intenso.
function makeVideo(file, seconds, fuerte) {
    const vol = fuerte ? `0.03*(1+20*between(t\\,${fuerte[0]}\\,${fuerte[1]}))` : '0.2';
    const codec = file.endsWith('.webm')
        ? ['-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus']
        : ['-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac'];
    execFileSync('ffmpeg', [
        '-v', 'error', '-y',
        '-f', 'lavfi', '-i', `testsrc2=size=320x180:rate=15:duration=${seconds}`,
        '-f', 'lavfi', '-i', `aevalsrc=${vol}*sin(2*PI*440*t):s=48000:d=${seconds}`,
        ...codec, '-shortest', file
    ]); // prettier-ignore
}

(async () => {
    const browser = await chromium.launch();
    let { context, page } = await setup(browser, { picker: true });

    // ===== Valores por defecto =====
    const defaults = await page.evaluate(() => {
        const keep = JSON.parse(JSON.stringify(plantillas));
        const rows = Array.from({ length: 25 }, (_, i) => ({ pos: i + 1, anime: `A${i}`, song: '' }));
        const out = [];
        for (const file of ['Ranking de openings.csv', 'Ranking de endings.csv', 'otro.csv']) {
            plantillas = { ...keep, file, rows };
            out.push(montajeConfig().count);
        }
        plantillas = keep;
        return out;
    });
    check(
        'Por defecto: top 20 en openings, top 15 en endings y todos si no se sabe',
        JSON.stringify(defaults) === '[20,15,25]',
        JSON.stringify(defaults)
    );
    const tops = await page.evaluate(() => {
        const keep = JSON.parse(JSON.stringify(plantillas));
        const rows = Array.from({ length: 25 }, (_, i) => ({ pos: i + 1, anime: `A${i}`, song: '' }));
        plantillas = { ...keep, file: 'OTAKU HUB · Ranking de openings · Top 12 · Otoño 2026.csv', rows };
        const fromName = [plantillasTopCount(), montajeConfig().count];
        plantillas.top = 8;
        plantillas.videoCount = 20; // nunca más que el corte
        const manual = [plantillasTopRows().length, montajeConfig().count, montajeConfig().rows.length];
        plantillas = keep;
        return { fromName, manual };
    });
    check('«Top 12» en el nombre del CSV: 12 plantillas y 12 en el vídeo', JSON.stringify(tops.fromName) === '[12,12]');
    check('Corte a mano (8): 8 plantillas y el vídeo no pasa de 8', JSON.stringify(tops.manual) === '[8,8,8]', JSON.stringify(tops.manual));
    await page.fill('#plantillasTop', '2');
    await page.dispatchEvent('#plantillasTop', 'change');
    check(
        'El campo «Puestos (top)» deja solo esas plantillas y ajusta el vídeo',
        (await page.$$('#plantillasList .plantilla-item')).length === 2 && (await page.inputValue('#montajeCount')) === '2'
    );
    await page.fill('#plantillasTop', '3');
    await page.dispatchEvent('#plantillasTop', 'change');
    check('Con 3 puestos en el CSV, el vídeo tiene 3', (await page.inputValue('#montajeCount')) === '3');
    check('10 segundos por puesto por defecto', (await page.inputValue('#montajeSeconds')) === '10');

    // ===== Ajustes del usuario =====
    await page.fill('#montajeSeconds', '4');
    await page.dispatchEvent('#montajeSeconds', 'change');
    await page.fill('#plantillasList .plantilla-item[data-index="1"] input[placeholder="auto"]', '12,5');
    await page.dispatchEvent('#plantillasList .plantilla-item[data-index="1"] input[placeholder="auto"]', 'change');
    check(
        'Resumen de la duración',
        (await page.textContent('#montajeResumen')).includes('Del puesto 3 al 1 · 4 s por puesto'),
        await page.textContent('#montajeResumen')
    );
    const cfg = await page.evaluate(() => montajeConfig());
    check(
        'El segundo de inicio a mano se guarda (admite coma decimal)',
        JSON.stringify(cfg.starts) === '{"2":12.5}',
        JSON.stringify(cfg.starts)
    );

    // ===== Preparar montaje en una carpeta =====
    await page.click('#btn-montaje');
    await page.waitForFunction(() => window.__written['montar-video.sh'], null, { timeout: 20000 });
    const written = await page.evaluate(() => window.__written);
    const names = Object.keys(written).sort();
    check(
        'Guarda las plantillas en "plantillas/", la intro, el outro y los dos scripts',
        JSON.stringify(names) ===
            JSON.stringify([
                'intro.mp4',
                'montar-video.bat',
                'montar-video.sh',
                'outro.mp4',
                'plantillas/01 - Anime Uno.png',
                'plantillas/02 - Anime Dos.png',
                'plantillas/03 - Anime Tres.png'
            ]),
        names.join(' | ')
    );
    check(
        'La intro y el outro son los de la app',
        written['intro.mp4'].size === fs.statSync(path.join(ROOT, 'assets/video/intro.mp4')).size &&
            written['outro.mp4'].size === fs.statSync(path.join(ROOT, 'assets/video/outro.mp4')).size
    );
    const ps1 = Buffer.from(written['montar-video.bat'].b64, 'base64').toString('utf8');
    const sh = Buffer.from(written['montar-video.sh'].b64, 'base64').toString('utf8');
    check(
        'Script de Windows: .bat de doble clic (lanza PowerShell sin el bloqueo de scripts), saltos de Windows y la configuración elegida',
        ps1.startsWith('<# : OTAKU HUB\r\n@echo off\r\nset "OTAKU_SCRIPT=%~f0"\r\npowershell -NoProfile -ExecutionPolicy Bypass') &&
            ![...ps1.slice(0, ps1.indexOf('#>'))].some(c => c.charCodeAt(0) > 127) &&
            ps1.includes('$env:OTAKU_SCRIPT') &&
            ps1.includes('\r\n') &&
            ps1.includes('$Puestos = 3 ') &&
            ps1.includes('$Segundos = 4 ') &&
            ps1.includes('$Inicios = @{ 2 = 12.5 }') &&
            ps1.includes("Join-Path $Dir 'OTAKU HUB - Ranking de openings - Otono 2026 - 2026-12-06 - Ranking - video.mp4'") &&
            ps1.includes('winget install --id Gyan.FFmpeg'),
        ps1.slice(0, 400)
    );
    check(
        'Script de Mac/Linux: la misma configuración y sin restos de la plantilla',
        sh.startsWith('#!/bin/bash') &&
            sh.includes('PUESTOS=3 ') &&
            sh.includes('2) echo 12.5;;') &&
            sh.includes('${#videos[@]}') &&
            !/__[A-Z]+__|%\{/.test(sh + ps1)
    );
    const toastText = await page.textContent('#toastRegion');
    check('Avisa de dónde se guardó y qué hacer', toastText.includes('OPs Otoño 2026') && toastText.includes('montar-video.bat'));
    await page.screenshot({ path: `${SHOTS}/montaje-video.png`, fullPage: true });

    // ===== Intro y outro de la app =====
    if (has('ffprobe')) {
        const info = f =>
            execFileSync('ffprobe', [
                '-v',
                'error',
                '-show_entries',
                'format=duration:stream=codec_type,width,height',
                '-of',
                'json',
                path.join(ROOT, f)
            ]).toString();
        const ok = [
            ['assets/video/intro.mp4', 5],
            ['assets/video/outro.mp4', 15]
        ].every(([f, secs]) => {
            const j = JSON.parse(info(f));
            const v = j.streams.find(s => s.codec_type === 'video');
            return (
                v.width === 1920 &&
                v.height === 1080 &&
                j.streams.some(s => s.codec_type === 'audio') &&
                Math.abs(Number(j.format.duration) - secs) < 0.2
            );
        });
        check('Intro de 5 s y outro de 15 s, 1920×1080 y con sonido', ok);
    }

    // ===== El script monta el vídeo de verdad =====
    if (has('ffmpeg') && has('bc')) {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'otaku-montaje-'));
        fs.mkdirSync(path.join(tmp, 'plantillas'));
        for (const n of names) if (!n.endsWith('.mp4')) fs.writeFileSync(path.join(tmp, n), Buffer.from(written[n].b64, 'base64'));
        // Intro y outro cortos para que la prueba sea rápida (el script mide su duración).
        for (const x of ['intro', 'outro'])
            execFileSync('ffmpeg', [
                '-v',
                'error',
                '-y',
                '-f',
                'lavfi',
                '-i',
                'color=c=pink:s=1920x1080:r=30:d=2',
                '-f',
                'lavfi',
                '-i',
                'sine=d=2',
                '-c:v',
                'libx264',
                '-preset',
                'ultrafast',
                '-c:a',
                'aac',
                '-shortest',
                path.join(tmp, `${x}.mp4`)
            ]);
        makeVideo(path.join(tmp, '01 - Anime Uno - OP1 - Uno.webm'), 40, [25, 29]); // estribillo en el segundo 25
        makeVideo(path.join(tmp, '02 - Anime Dos - OP1 - Dos.mp4'), 30);
        makeVideo(path.join(tmp, '03 - Anime Tres - OP1 - Tres.mp4'), 20); // corto: se coge el final
        fs.writeFileSync(path.join(tmp, 'notas.txt'), 'no es un vídeo');
        const out = path.join(tmp, 'OTAKU HUB - Ranking de openings - Otono 2026 - 2026-12-06 - Ranking - video.mp4');
        const probe = () => {
            const j = JSON.parse(
                execFileSync('ffprobe', [
                    '-v',
                    'error',
                    '-show_entries',
                    'format=duration:stream=codec_type,width,height',
                    '-of',
                    'json',
                    out
                ]).toString()
            );
            return {
                d: Number(j.format.duration),
                v: j.streams.find(s => s.codec_type === 'video'),
                a: j.streams.some(s => s.codec_type === 'audio')
            };
        };
        // 2 - 0.8 (intro) + 3 × 4 + 0.6 (puestos) - 0.8 + 2 (outro)
        const expected = 2 - 0.8 + 12.6 - 0.8 + 2;
        const run = (cmd, args, label) => {
            const r = spawnSync(cmd, args, {
                cwd: tmp,
                env: { ...process.env, OTAKU_NO_PAUSE: '1' },
                encoding: 'utf8',
                timeout: 240000,
                maxBuffer: 64 * 1024 * 1024
            });
            const log = `[salida ${r.status}${r.signal ? ' ' + r.signal : ''}${r.error ? ' ' + r.error.message : ''}] ${r.stdout || ''}${r.stderr || ''}`;
            const ok = r.status === 0 && fs.existsSync(out);
            const p = ok ? probe() : null;
            check(
                `${label}: crea el vídeo final (1920×1080, con sonido, ${expected.toFixed(1)} s)`,
                ok && p.v.width === 1920 && p.a && Math.abs(p.d - expected) < 0.3,
                ok ? `${p.d} s` : log.slice(-600)
            );
            const m = log.match(
                /Puesto 3 desde el segundo ([\d.]+)[\s\S]*Puesto 2 desde el segundo ([\d.]+)[\s\S]*Puesto 1 desde el segundo ([\d.]+)/
            );
            check(
                `${label}: del último al primero; inicio automático en el estribillo, a mano donde se indicó y el final si el vídeo es corto`,
                !!m && Math.abs(Number(m[1]) - 15.4) < 0.01 && Number(m[2]) === 12.5 && Math.abs(Number(m[3]) - 25) <= 1,
                m ? m.slice(1).join(' / ') : log.slice(0, 400)
            );
            if (fs.existsSync(out)) fs.unlinkSync(out);
        };
        run('bash', ['montar-video.sh'], 'Mac/Linux');
        if (has('pwsh')) {
            // Lo mismo que hace la cabecera del .bat: PowerShell ejecuta el propio archivo.
            const runBat = label => {
                const prev = process.env.OTAKU_SCRIPT;
                process.env.OTAKU_SCRIPT = path.join(tmp, 'montar-video.bat');
                run(
                    'pwsh',
                    ['-NoProfile', '-NonInteractive', '-Command', 'iex ([IO.File]::ReadAllText($env:OTAKU_SCRIPT, [Text.Encoding]::UTF8))'],
                    label
                );
                if (prev === undefined) delete process.env.OTAKU_SCRIPT;
                else process.env.OTAKU_SCRIPT = prev;
            };
            runBat('Windows (.bat)');
            if (results.some(x => x.startsWith('❌ Windows'))) {
                const diag = spawnSync(
                    'pwsh',
                    [
                        '-NoProfile',
                        '-Command',
                        "Write-Host 'hola'; $PSVersionTable.PSVersion.ToString(); $e = $null; [void][System.Management.Automation.Language.Parser]::ParseInput([IO.File]::ReadAllText((Resolve-Path ./montar-video.bat).Path), [ref]$null, [ref]$e); 'errores: ' + ($e | Out-String); Get-ChildItem -Recurse | Select-Object -ExpandProperty Name"
                    ],
                    { cwd: tmp, env: { ...process.env, OTAKU_NO_PAUSE: '1' }, encoding: 'utf8', timeout: 240000 }
                );
                results.push(
                    `❌ Diagnóstico PowerShell: [${diag.status}] ${((diag.stdout || '') + (diag.stderr || '')).replace(/\s*\n/g, ' ⏎ ')}`.slice(
                        0,
                        3000
                    )
                );
            }
        } else results.push('ℹ️ PowerShell no está instalado aquí: el .bat no se ejecuta en esta máquina');
        // Falta un vídeo: se salta ese puesto y avisa.
        fs.unlinkSync(path.join(tmp, '02 - Anime Dos - OP1 - Dos.mp4'));
        const r = spawnSync('bash', ['montar-video.sh'], { cwd: tmp, encoding: 'utf8', timeout: 240000 });
        check(
            'Si falta un vídeo, avisa y monta el resto',
            r.status === 0 && r.stdout.includes('falta el vídeo del puesto 2') && fs.existsSync(out),
            (r.stdout + r.stderr).slice(-300)
        );
        execFileSync('rm', ['-rf', tmp]);
    } else {
        results.push('ℹ️ FFmpeg no está instalado aquí: el montaje real no se prueba en esta máquina');
    }
    await context.close();

    // ===== Sin selector de carpeta: ZIP =====
    ({ context, page } = await setup(browser, { picker: false }));
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.click('#btn-montaje')]);
    const zipPath = path.join(os.tmpdir(), `otaku-montaje-${Date.now()}.zip`);
    await download.saveAs(zipPath);
    let list = '';
    try {
        execFileSync('unzip', ['-tq', zipPath]);
        list = execFileSync('unzip', ['-Z1', zipPath]).toString().trim().split('\n').sort().join(' | ');
    } catch (e) {
        list = `ZIP no válido: ${e.message}`;
    }
    check(
        'Sin selector de carpeta: un ZIP válido con todo (para descomprimir junto a los vídeos)',
        download.suggestedFilename() === 'OTAKU HUB - Ranking de openings - Otono 2026 - 2026-12-06 - Ranking - montaje.zip' &&
            list ===
                'intro.mp4 | montar-video.bat | montar-video.sh | outro.mp4 | plantillas/01 - Anime Uno.png | plantillas/02 - Anime Dos.png | plantillas/03 - Anime Tres.png',
        `${download.suggestedFilename()} · ${list}`
    );
    fs.unlinkSync(zipPath);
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
