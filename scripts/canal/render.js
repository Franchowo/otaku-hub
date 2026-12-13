/* global window, document, render -- se ejecutan dentro de la página, con page.evaluate */
// Genera la imagen del canal KawaiiPatata (intro, outro, avatar y banner).
//   node scripts/canal/musica.js intro intro.wav        (y lo mismo con outro)
//   node scripts/canal/render.js intro video intro.mp4 intro.wav
//   node scripts/canal/render.js outro video outro.mp4 outro.wav
//   node scripts/canal/render.js avatar png 4           -> avatar.png (800×800)
//   node scripts/canal/render.js banner png 4           -> banner.png (2560×1440)
//   node scripts/canal/render.js intro stills 1,4,14    -> fotogramas sueltos (jpg)
// Los archivos se crean en la carpeta actual. Necesita Playwright y FFmpeg.
// Tras regenerar la intro o el outro, cópialos (recomprimidos) a assets/video/.
const { chromium } = require('playwright');
const http = require('http'),
    fs = require('fs'),
    path = require('path'),
    { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..', '..');
const DIR = process.cwd();
const [, , kind, mode, arg, wav] = process.argv;
const types = { '.html': 'text/html', '.woff2': 'font/woff2' };
const server = http
    .createServer((q, r) => {
        const p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]));
        fs.readFile(p, (e, d) => {
            if (e) return (r.writeHead(404), r.end());
            r.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' });
            r.end(d);
        });
    })
    .listen(0);
(async () => {
    const port = server.address().port;
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    page.on('pageerror', e => console.error('pageerror', e.message));
    await page.goto(`http://localhost:${port}/scripts/canal/anim.html?kind=${kind}${process.env.SAFE ? '&safe=1' : ''}`);
    await page.evaluate(() => window.ready);
    const frame = async t =>
        Buffer.from(
            (await page.evaluate(t => (render(t), document.getElementById('c').toDataURL('image/jpeg', 0.93)), t)).split(',')[1],
            'base64'
        );
    if (mode === 'png') {
        const b64 = await page.evaluate(t => (render(t), document.getElementById('c').toDataURL('image/png')), Number(arg));
        fs.writeFileSync(path.join(DIR, `${kind}.png`), Buffer.from(b64.split(',')[1], 'base64'));
    } else if (mode === 'stills') {
        for (const t of arg.split(',').map(Number)) fs.writeFileSync(path.join(DIR, `still-${kind}-${t}.jpg`), await frame(t));
    } else {
        const ff = spawn(
            'ffmpeg',
            [
                '-y',
                '-loglevel',
                'error',
                '-f',
                'image2pipe',
                '-c:v',
                'mjpeg',
                '-framerate',
                '30',
                '-i',
                '-',
                '-i',
                wav,
                '-c:v',
                'libx264',
                '-preset',
                'medium',
                '-crf',
                '17',
                '-pix_fmt',
                'yuv420p',
                '-c:a',
                'aac',
                '-b:a',
                '256k',
                '-ar',
                '48000',
                '-shortest',
                arg
            ],
            { stdio: ['pipe', 'inherit', 'inherit'] }
        );
        const frames = (kind === 'intro' ? 5 : 15) * 30;
        for (let i = 0; i < frames; i++) {
            const buf = await frame(i / 30);
            if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
        }
        ff.stdin.end();
        await new Promise(r => ff.on('close', r));
    }
    await browser.close();
    server.close();
    console.log('ok', kind, mode);
})();
