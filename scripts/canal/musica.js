// Música original para la intro (5 s) y el outro (15 s) (chiptune kawaii), WAV estéreo 44.1 kHz.
// Uso: node musica.js intro|outro salida.wav
const fs = require('fs');
const [, , kind = 'intro', out = `${kind}.wav`] = process.argv;
const intro = kind === 'intro';
const SR = 44100,
    DUR = intro ? 5 : 15,
    N = SR * DUR;
const L = new Float32Array(N),
    R = new Float32Array(N);
const mtof = m => 440 * Math.pow(2, (m - 69) / 12);
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;

function add(t0, dur, fn, { gain = 0.2, pan = 0, attack = 0.005, release = 0.05 } = {}) {
    const s0 = Math.floor(t0 * SR),
        len = Math.floor((dur + release) * SR);
    const gl = gain * Math.cos(((pan + 1) * Math.PI) / 4),
        gr = gain * Math.sin(((pan + 1) * Math.PI) / 4);
    for (let i = 0; i < len && s0 + i < N; i++) {
        if (s0 + i < 0) continue;
        const t = i / SR;
        let env = t < attack ? t / attack : 1;
        if (t > dur) env *= Math.max(0, 1 - (t - dur) / release);
        const v = fn(t) * env;
        L[s0 + i] += v * gl;
        R[s0 + i] += v * gr;
    }
}
const square =
    (f, duty = 0.5) =>
    t =>
        (t * f) % 1 < duty ? 1 : -1;
const tri = f => t => 1 - 4 * Math.abs(((t * f + 0.25) % 1) - 0.5);
const sine = f => t => Math.sin(2 * Math.PI * f * t);
const decay = (fn, k) => t => fn(t) * Math.exp(-k * t);

const BPM = intro ? 150 : 120,
    B = 60 / BPM;
// Do mayor: C - G - Am - F
const CHORDS = [
    [60, 64, 67],
    [55, 59, 62],
    [57, 60, 64],
    [53, 57, 60]
];
const start = intro ? 0.8 : 0.4,
    end = intro ? 3.6 : 12.8;

// Brillo inicial (glissando ascendente)
for (let i = 0; i < 12; i++) {
    const m = 72 + [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 28][i];
    add(0.05 + i * 0.05, 0.12, decay(sine(mtof(m)), 10), { gain: 0.12, pan: i % 2 ? 0.4 : -0.4, release: 0.3 });
}
if (intro) add(0, 0.7, t => rnd() * Math.min(1, t * 2), { gain: 0.06, release: 0.2 }); // whoosh

const PATTERNS = [
    [0, 1, 2, 1, 3, 2, 1, 2],
    [2, 3, 4, 3, 2, 1, 0, 1],
    [0, 2, 1, 3, 2, 4, 3, 2],
    [4, 3, 2, 3, 1, 2, 0, -1]
];
for (let t = start, beat = 0; t < end - 0.01; t += B, beat++) {
    const bar = Math.floor(beat / 4),
        ch = CHORDS[bar % 4],
        inBar = beat % 4;
    // Batería
    add(t, 0.15, t2 => Math.sin(2 * Math.PI * (50 + 120 * Math.exp(-t2 * 30)) * t2) * Math.exp(-t2 * 18), {
        gain: intro ? 0.55 : 0.35
    });
    if (inBar % 2 === 1)
        add(
            t,
            0.12,
            decay(() => rnd(), 25),
            { gain: intro ? 0.18 : 0.1 }
        );
    add(
        t + B / 2,
        0.03,
        decay(() => rnd(), 60),
        { gain: 0.07, pan: 0.3 }
    );
    // Bajo
    for (let k = 0; k < 2; k++) {
        add(t + (k * B) / 2, B / 2 - 0.02, tri(mtof(ch[0] - 24)), { gain: 0.3 });
    }
    // Acorde de fondo al inicio de cada compás
    if (inBar === 0) {
        ch.forEach((m, j) =>
            add(t, B * 4 - 0.05, t2 => square(mtof(m), 0.25)(t2) * 0.5 + sine(mtof(m + 12))(t2) * 0.5, {
                gain: 0.035,
                pan: [-0.5, 0, 0.5][j],
                attack: 0.05,
                release: 0.15
            })
        );
    }
    // Melodía (corcheas sobre las notas del acorde)
    const pat = PATTERNS[Math.floor(bar / 2) % 4];
    for (let k = 0; k < 2; k++) {
        const idx = pat[inBar * 2 + k];
        if (idx < 0) continue;
        const tones = [ch[0] + 12, ch[1] + 12, ch[2] + 12, ch[0] + 24, ch[1] + 24];
        const m = tones[idx];
        const tt = t + (k * B) / 2;
        if (intro) add(tt, B / 2 - 0.03, square(mtof(m), 0.5), { gain: 0.07, pan: -0.15 });
        else
            add(
                tt,
                B / 2,
                decay(t2 => sine(mtof(m))(t2) + 0.4 * sine(mtof(m + 12))(t2), 6),
                { gain: 0.16, release: 0.3 }
            );
        add(tt + B * 0.75, B / 2, decay(sine(mtof(m + 12)), 8), { gain: 0.03, pan: 0.5 }); // eco
    }
}
// Golpe final
[48, 60, 64, 67, 72, 76].forEach((m, j) =>
    add(
        end,
        DUR - end - 0.3,
        decay(t => square(mtof(m), 0.3)(t) * 0.4 + sine(mtof(m))(t) * 0.6, 1.6),
        {
            gain: 0.1,
            pan: (j / 5) * 1.2 - 0.6,
            release: 0.25
        }
    )
);
add(
    end,
    1.6,
    decay(() => rnd(), 2.5),
    { gain: 0.12 }
);
add(end, 0.2, t2 => Math.sin(2 * Math.PI * (50 + 120 * Math.exp(-t2 * 30)) * t2) * Math.exp(-t2 * 12), { gain: 0.6 });

// Limitador suave + fundido de salida
const buf = Buffer.alloc(44 + N * 4);
buf.write('RIFF', 0);
buf.writeUInt32LE(36 + N * 4, 4);
buf.write('WAVEfmt ', 8);
buf.writeUInt32LE(16, 16);
buf.writeUInt16LE(1, 20);
buf.writeUInt16LE(2, 22);
buf.writeUInt32LE(SR, 24);
buf.writeUInt32LE(SR * 4, 28);
buf.writeUInt16LE(4, 32);
buf.writeUInt16LE(16, 34);
buf.write('data', 36);
buf.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) {
    const fade = Math.min(1, (N - i) / (SR * 0.3));
    buf.writeInt16LE(Math.round(Math.tanh(L[i] * 1.2) * 0.9 * fade * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(Math.tanh(R[i] * 1.2) * 0.9 * fade * 32767), 46 + i * 4);
}
fs.writeFileSync(out, buf);
console.log('ok', out);
