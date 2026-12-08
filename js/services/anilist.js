// --- CLIENTE GRAPHQL DE ANILIST ---
// Toda la app comparte el límite de AniList (unas 30 peticiones por minuto;
// si se pasa, responde 429 y bloquea alrededor de un minuto). Por eso las
// peticiones pasan por una sola cola:
// - como mucho ANILIST_PER_MIN por minuto (ventana deslizante) y con un
//   pequeño hueco entre ellas, así que unas pocas seguidas salen al momento;
// - con prioridad: lo que pide el usuario («high», por defecto «normal»)
//   va antes que las portadas de fondo («low»);
// - con un 429, TODA la app espera lo que pida AniList (Retry-After o 60 s)
//   en vez de seguir insistiendo y alargar el bloqueo.
// Lanza Error("RATE_LIMIT") con 429 (si no quedan reintentos) para que
// quien llama decida. Con { retries } espera y reintenta sola, y con
// { onWait(segundos) } avisa de la espera.
// Ya no se usa corsproxy.io: era un tercero innecesario (solo hacía falta al
// abrir index.html como file://; usa un servidor local).
const ANILIST_URL = 'https://graphql.anilist.co';
const ANILIST_PER_MIN = 25;
const ANILIST_GAP_MS = 250;
const ANILIST_PAUSE_MS = 60000;
const ANILIST_PRIORITY = { high: 0, normal: 1, low: 2 };
const anilistWaiting = [];
let anilistPausedUntil = 0;
let anilistSent = []; // instantes de las últimas peticiones (último minuto)
let anilistPumping = false;
let anilistSeq = 0;

const anilistSleep = ms => new Promise(res => setTimeout(res, ms));

// Turno en la cola: se resuelve cuando toca enviar.
function anilistTurn(priority) {
    return new Promise(resolve => {
        anilistWaiting.push({ p: ANILIST_PRIORITY[priority] ?? 1, resolve, at: anilistSeq++ });
        anilistWaiting.sort((a, b) => a.p - b.p || a.at - b.at);
        anilistPump();
    });
}

async function anilistPump() {
    if (anilistPumping) return;
    anilistPumping = true;
    try {
        while (anilistWaiting.length) {
            const now = Date.now();
            anilistSent = anilistSent.filter(t => now - t < 60000);
            const last = anilistSent[anilistSent.length - 1] || 0;
            const windowWait = anilistSent.length >= ANILIST_PER_MIN ? anilistSent[0] + 60000 - now : 0;
            const wait = Math.max(anilistPausedUntil - now, last + ANILIST_GAP_MS - now, windowWait);
            if (wait > 0) {
                await anilistSleep(Math.min(wait, 1000));
                continue;
            }
            anilistSent.push(Date.now());
            anilistWaiting.shift().resolve();
        }
    } finally {
        anilistPumping = false;
    }
}

function anilistPauseFor(response) {
    const secs = response && parseInt(response.headers.get('Retry-After'), 10);
    const ms = secs > 0 ? Math.min(secs, 120) * 1000 + 500 : ANILIST_PAUSE_MS;
    anilistPausedUntil = Math.max(anilistPausedUntil, Date.now() + ms);
}

async function fetchAnilist(query, variables = {}, { retries = 0, priority = 'normal', onWait = null } = {}) {
    for (let attempt = 0; ; attempt++) {
        await anilistTurn(priority);
        let response;
        try {
            response = await fetch(ANILIST_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify({ query, variables })
            });
        } catch (e) {
            // Un 429 de AniList a veces llega sin cabeceras CORS y el navegador
            // lo da como error de red: con reintentos, se espera un poco.
            // Pausa TODA la cola (como un 429): si cada petición siguiera
            // probando por su cuenta, el bloqueo de AniList se alargaría.
            if (attempt >= retries) throw new Error('NETWORK');
            anilistPausedUntil = Math.max(anilistPausedUntil, Date.now() + (attempt ? ANILIST_PAUSE_MS : 15000));
            if (onWait) onWait(Math.ceil((anilistPausedUntil - Date.now()) / 1000));
            continue;
        }
        if (response.status === 429) {
            anilistPauseFor(response);
            if (attempt >= retries) throw new Error('RATE_LIMIT');
            if (onWait) onWait(Math.ceil((anilistPausedUntil - Date.now()) / 1000));
            continue; // la cola ya espera hasta que AniList deje
        }
        if (response.status === 404) return { data: null };
        if (!response.ok) {
            // AniList caído: un solo reintento corto (no tiene sentido esperar más).
            if (response.status >= 500 && attempt < Math.min(retries, 1)) {
                await anilistSleep(2000);
                continue;
            }
            throw new Error('API_ERROR');
        }
        return response.json();
    }
}

// URL de portada válida (la caché de portadas guarda un «?» en data: cuando
// no encuentra nada: eso no es una portada).
const isRealCover = url => !!url && !String(url).startsWith('data:');
