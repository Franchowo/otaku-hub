// =====================================================================
// MONTAJE DEL VÍDEO DEL TOP
// ---------------------------------------------------------------------
// Prepara, en la carpeta donde están los vídeos del ranking, todo lo que
// hace falta para montar el vídeo con FFmpeg en el ordenador del usuario:
// - plantillas/NN - Anime.png (las de la sección Plantillas),
// - intro.mp4 y outro.mp4 (assets/video),
// - MONTAR VIDEO.bat (Windows, doble clic) que lanza montar-video.ps1,
//   y montar-video.sh (Mac/Linux).
// El script junta: intro → puestos del último al primero (cada uno con su
// OP/ED y su plantilla encima) → outro, con transiciones y el volumen
// igualado. De cada vídeo coge los N segundos más intensos (suele ser el
// estribillo) salvo que se indique a mano el segundo de inicio.
// Los vídeos se reconocen por el número de puesto al principio del nombre
// ("01 - …webm"), que es como los guarda «Descargar vídeos» del ranker.
// =====================================================================

const MONTAJE_ASSETS = { intro: 'assets/video/intro.mp4', outro: 'assets/video/outro.mp4' };
const MONTAJE_DEFAULT_SECONDS = 10;

// Por defecto, los mismos puestos que el corte de Plantillas (top 20 en
// openings y top 15 en endings si no se ha elegido otro); nunca más.
function montajeDefaultCount() {
    return plantillasTopCount();
}

function montajeConfig() {
    const top = plantillasTopCount();
    const count = Math.max(1, Math.min(parseInt(plantillas.videoCount, 10) || top, top));
    const seconds = Math.max(3, Math.min(60, parseFloat(plantillas.seconds) || MONTAJE_DEFAULT_SECONDS));
    const rows = plantillas.rows.filter(r => Number(r.pos) >= 1 && Number(r.pos) <= count).sort((a, b) => a.pos - b.pos);
    const starts = {};
    rows.forEach(r => {
        const s = parseFloat(String(r.start || '').replace(',', '.'));
        if (Number.isFinite(s) && s >= 0) starts[r.pos] = Math.round(s * 10) / 10;
    });
    return { count, seconds, rows, starts, title: `${plantillasBaseName()} - video` };
}

// Nombre base en ASCII a partir del CSV (para el ZIP y el vídeo final).
function plantillasBaseName() {
    const base = (plantillas.file || 'ranking')
        .replace(/\.csv$/i, '')
        .replace(/\s*·\s*/g, ' - ')
        .normalize('NFD')
        .replace(/[^\x20-\x7e]/g, '');
    return safeFileName(base) || 'ranking';
}

const MONTAJE_PS1 = String.raw`# OTAKU HUB: monta el vídeo del top con FFmpeg.
# Este archivo va en la carpeta con los vídeos del ranking ("01 - ....webm"),
# junto a la carpeta "plantillas", intro.mp4 y outro.mp4.
# Para lanzarlo: doble clic en "MONTAR VIDEO.bat" (en la misma carpeta).
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
$Inv = [Globalization.CultureInfo]::InvariantCulture
$Dir = $PSScriptRoot
$Salida = Join-Path $Dir __TITULO__
$Puestos = __PUESTOS__        # se monta del puesto __PUESTOS__ al 1
$Segundos = __SEGUNDOS__        # duración de cada puesto
$Inicios = @{ __INICIOS__ }   # puesto = segundo de inicio a mano (el resto, automático)
$T = 0.6; $TIn = 0.8; $TOut = 0.8

# Mensajes por la consola (Write-Host puede perderse al salir con exit).
function Say($m) { [Console]::Out.WriteLine($m); [Console]::Out.Flush() }
function Fin($msg) {
    Say ''
    Say $msg
    if (-not $env:OTAKU_NO_PAUSE) { Read-Host 'Pulsa Intro para cerrar' | Out-Null }
    exit
}
function Num($x) { ([double]$x).ToString('0.###', $Inv) }
# Las opciones con «:» (como '-c:v') van entre comillas: si no, PowerShell las parte en dos.
function FF {
    & ffmpeg -nostdin -hide_banner -v error -y @args
    if ($LASTEXITCODE -ne 0) { throw 'FFmpeg ha fallado (mira el mensaje de arriba).' }
}
function Dur($f) { [double]::Parse((& ffprobe -v error -show_entries format=duration -of csv=p=0 $f), $Inv) }
function Buscar($carpeta, $pos, $exts) {
    if (-not (Test-Path -LiteralPath $carpeta)) { return $null }
    Get-ChildItem -LiteralPath $carpeta -File |
        Where-Object { $_.Name -match ('^0*' + $pos + ' - ') -and ($exts -contains $_.Extension.ToLower()) } |
        Select-Object -First 1
}
# Los segundos más intensos (suele ser el estribillo), a partir del segundo 20.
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

if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
    Say 'Falta FFmpeg. Instálalo una sola vez: abre PowerShell y escribe'
    Say '    winget install --id Gyan.FFmpeg'
    Fin 'Después cierra esta ventana y vuelve a ejecutar el script.'
}
foreach ($x in 'intro.mp4', 'outro.mp4') {
    if (-not (Test-Path -LiteralPath (Join-Path $Dir $x))) { Fin ('Falta ' + $x + ' junto a este script.') }
}
$lista = @()
for ($p = $Puestos; $p -ge 1; $p--) {
    # Ojo: en PowerShell $t y $T son la misma variable; por eso estos nombres.
    $vid = Buscar $Dir $p @('.webm', '.mp4', '.mkv')
    $png = Buscar (Join-Path $Dir 'plantillas') $p @('.png')
    if (-not $vid) { Say ('Aviso: falta el vídeo del puesto ' + $p + ' (se salta).'); continue }
    if (-not $png) { Say ('Aviso: falta la plantilla del puesto ' + $p + ' (se salta).'); continue }
    $lista += [pscustomobject]@{ Pos = $p; Video = $vid.FullName; Plantilla = $png.FullName }
}
if ($lista.Count -eq 0) { Fin 'No hay ningún puesto con vídeo y plantilla. ¿Está el script en la carpeta de los vídeos?' }

$Tmp = Join-Path ([IO.Path]::GetTempPath()) ('otaku-montaje-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $Tmp | Out-Null
$mensaje = ''
try {
    $len = Num ($Segundos + $T)
    $n = $lista.Count
    for ($i = 0; $i -lt $n; $i++) {
        $it = $lista[$i]
        $dur = Dur $it.Video
        if ($Inicios.ContainsKey($it.Pos)) { $ini = [double]$Inicios[$it.Pos] } else { $ini = MejorInicio $it.Video $dur }
        Say ('[' + ($i + 1) + '/' + $n + '] Puesto ' + $it.Pos + ' desde el segundo ' + (Num $ini))
        FF -ss (Num $ini) -t $len -i $it.Video -filter_complex '[0:v]scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,fps=30,setsar=1,format=yuv420p[o];[0:a]aresample=48000,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,afade=t=in:d=0.25[a]' -map '[o]' -map '[a]' -t $len '-c:v' libx264 -preset veryfast -crf 16 '-c:a' pcm_s16le -ar 48000 -ac 2 (Join-Path $Tmp ('p' + $i + '.mkv'))
        Copy-Item -LiteralPath $it.Plantilla -Destination (Join-Path $Tmp ('t' + $i + '.png'))
    }
    Say 'Preparando intro y outro...'
    foreach ($x in 'intro', 'outro') {
        FF -i (Join-Path $Dir ($x + '.mp4')) -vf 'fps=30,format=yuv420p' -af 'loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000' '-c:v' libx264 -preset veryfast -crf 16 '-c:a' pcm_s16le -ac 2 (Join-Path $Tmp ($x + '.mkv'))
    }
    Say 'Montando los puestos...'
    $inputs = @()
    for ($k = 0; $k -lt $n; $k++) { $inputs += @('-i', (Join-Path $Tmp ('p' + $k + '.mkv'))) }
    for ($k = 0; $k -lt $n; $k++) { $inputs += @('-loop', '1', '-framerate', '30', '-t', $len, '-i', (Join-Path $Tmp ('t' + $k + '.png'))) }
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
    FF @inputs -filter_complex $fc -map '[vout]' -map '[aout]' '-c:v' libx264 -preset veryfast -crf 16 '-c:a' pcm_s16le -ar 48000 -ac 2 (Join-Path $Tmp 'centro.mkv')
    Say 'Uniendo intro, puestos y outro...'
    $di = Dur (Join-Path $Tmp 'intro.mkv')
    $dm = Dur (Join-Path $Tmp 'centro.mkv')
    $o1 = Num ($di - $TIn)
    $o2 = Num ($di - $TIn + $dm - $TOut)
    $fc = '[0:v][1:v]xfade=transition=fadewhite:duration=' + (Num $TIn) + ':offset=' + $o1 + '[x1];[x1][2:v]xfade=transition=fade:duration=' + (Num $TOut) + ':offset=' + $o2 + ',format=yuv420p[v];[0:a][1:a]acrossfade=d=' + (Num $TIn) + '[y1];[y1][2:a]acrossfade=d=' + (Num $TOut) + '[a]'
    FF -i (Join-Path $Tmp 'intro.mkv') -i (Join-Path $Tmp 'centro.mkv') -i (Join-Path $Tmp 'outro.mkv') -filter_complex $fc -map '[v]' -map '[a]' '-c:v' libx264 -preset medium -crf 19 -pix_fmt yuv420p '-c:a' aac '-b:a' 192k -ar 48000 -movflags +faststart $Salida
    $mensaje = 'Listo: ' + $Salida
} catch {
    $mensaje = 'No se pudo montar el vídeo: ' + $_.Exception.Message
} finally {
    Remove-Item -LiteralPath $Tmp -Recurse -Force -ErrorAction SilentlyContinue
}
Fin $mensaje
`;

const MONTAJE_SH = String.raw`#!/bin/bash
# OTAKU HUB: monta el vídeo del top con FFmpeg (Mac / Linux).
# Este archivo va en la carpeta con los vídeos del ranking ("01 - ....webm"),
# junto a la carpeta "plantillas", intro.mp4 y outro.mp4.
# En Terminal: bash montar-video.sh   (FFmpeg en Mac: brew install ffmpeg)
DIR="$(cd "$(dirname "$0")" && pwd)"
SALIDA="$DIR/"__TITULO__
PUESTOS=__PUESTOS__        # se monta del puesto __PUESTOS__ al 1
SEG=__SEGUNDOS__            # duración de cada puesto
inicio_manual() { case "$1" in __INICIOS__ esac; }
T=0.6; TIN=0.8; TOUT=0.8

command -v ffmpeg >/dev/null || { echo "Falta FFmpeg. Mac: brew install ffmpeg · Linux: sudo apt install ffmpeg"; exit 1; }
for x in intro.mp4 outro.mp4; do [ -f "$DIR/$x" ] || { echo "Falta $x junto a este script."; exit 1; }; done

calc() { echo "$*" | bc -l | awk '{ printf "%.3f", $0 }'; }
dur() { ffprobe -v error -show_entries format=duration -of csv=p=0 "$1"; }
buscar() { # carpeta puesto extensiones
    local f b
    for f in "$1"/*; do
        [ -f "$f" ] || continue
        b=$(basename "$f")
        if echo "$b" | grep -Eiq "^0*$2 - .*\.($3)$"; then echo "$f"; return; fi
    done
}
mejor_inicio() { # vídeo duración
    if [ "$(calc "$2 < 20 + $SEG + $T")" = "1.000" ]; then calc "if ($2 - $SEG - $T > 0) $2 - $SEG - $T else 0"; return; fi
    ffmpeg -nostdin -v error -i "$1" -vn -af "aresample=8000,asetnsamples=4000,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-" -f null - |
        awk -v dur="$2" -v seg="$SEG" -v t="$T" -F= '/RMS_level/ { v=$2; if (v !~ /^-?[0-9.]+$/) v=-90; if (v < -90) v=-90; e[n++]=10^(v/10) }
        END { w=seg*2; best=-1; bs=20
              for (s=40; s+w <= n && s/2+seg+t <= dur; s++) { sum=0; for (k=0;k<w;k++) sum+=e[s+k]; if (sum>best) { best=sum; bs=s/2 } }
              print bs }'
}

videos=(); plantillas=(); pos=()
for ((p=PUESTOS; p>=1; p--)); do
    v=$(buscar "$DIR" "$p" "webm|mp4|mkv")
    t=$(buscar "$DIR/plantillas" "$p" "png")
    [ -z "$v" ] && { echo "Aviso: falta el vídeo del puesto $p (se salta)."; continue; }
    [ -z "$t" ] && { echo "Aviso: falta la plantilla del puesto $p (se salta)."; continue; }
    videos+=("$v"); plantillas+=("$t"); pos+=("$p")
done
N=%{#videos[@]}
[ "$N" -eq 0 ] && { echo "No hay ningún puesto con vídeo y plantilla. ¿Está el script en la carpeta de los vídeos?"; exit 1; }

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
set -e
FF() { ffmpeg -nostdin -hide_banner -v error -y "$@"; }
len=$(calc "$SEG + $T")
for ((i=0; i<N; i++)); do
    ini=$(inicio_manual "%{pos[$i]}")
    [ -z "$ini" ] && ini=$(mejor_inicio "%{videos[$i]}" "$(dur "%{videos[$i]}")")
    echo "[$((i+1))/$N] Puesto %{pos[$i]} desde el segundo $ini"
    FF -ss "$ini" -t "$len" -i "%{videos[$i]}" -filter_complex "[0:v]scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,fps=30,setsar=1,format=yuv420p[o];[0:a]aresample=48000,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,afade=t=in:d=0.25[a]" \
        -map "[o]" -map "[a]" -t "$len" -c:v libx264 -preset veryfast -crf 16 -c:a pcm_s16le -ar 48000 -ac 2 "$TMP/p$i.mkv"
    cp "%{plantillas[$i]}" "$TMP/t$i.png"
done
echo "Preparando intro y outro..."
for x in intro outro; do
    FF -i "$DIR/$x.mp4" -vf "fps=30,format=yuv420p" -af "loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000" -c:v libx264 -preset veryfast -crf 16 -c:a pcm_s16le -ac 2 "$TMP/$x.mkv"
done
echo "Montando los puestos..."
inputs=()
for ((k=0; k<N; k++)); do inputs+=(-i "$TMP/p$k.mkv"); done
for ((k=0; k<N; k++)); do inputs+=(-loop 1 -framerate 30 -t "$len" -i "$TMP/t$k.png"); done
fc=""
for ((k=0; k<N; k++)); do fc+="[$((N+k)):v]format=rgba,setsar=1[tp$k];"; done
pv="0:v"; pa="0:a"; pt="tp0"
for ((k=1; k<N; k++)); do
    off=$(calc "$k * $SEG")
    fc+="[$pv][$k:v]xfade=transition=smoothleft:duration=$T:offset=$off[v$k];"
    fc+="[$pa][$k:a]acrossfade=d=$T:c1=tri:c2=tri[a$k];"
    fc+="[$pt][tp$k]xfade=transition=fade:duration=$T:offset=$off[tt$k];"
    pv="v$k"; pa="a$k"; pt="tt$k"
done
fc+="[$pv][$pt]overlay=0:0:format=auto,format=yuv420p[vout];[$pa]anull[aout]"
FF "%{inputs[@]}" -filter_complex "$fc" -map "[vout]" -map "[aout]" -c:v libx264 -preset veryfast -crf 16 -c:a pcm_s16le -ar 48000 -ac 2 "$TMP/centro.mkv"
echo "Uniendo intro, puestos y outro..."
o1=$(calc "$(dur "$TMP/intro.mkv") - $TIN")
o2=$(calc "$o1 + $(dur "$TMP/centro.mkv") - $TOUT")
FF -i "$TMP/intro.mkv" -i "$TMP/centro.mkv" -i "$TMP/outro.mkv" -filter_complex \
    "[0:v][1:v]xfade=transition=fadewhite:duration=$TIN:offset=$o1[x1];[x1][2:v]xfade=transition=fade:duration=$TOUT:offset=$o2,format=yuv420p[v];[0:a][1:a]acrossfade=d=$TIN[y1];[y1][2:a]acrossfade=d=$TOUT[a]" \
    -map "[v]" -map "[a]" -c:v libx264 -preset medium -crf 19 -pix_fmt yuv420p -c:a aac -b:a 192k -ar 48000 -movflags +faststart "$SALIDA"
echo "Listo: $SALIDA"
`;

function buildMontajeScript(kind, cfg = montajeConfig()) {
    const file = `${cfg.title}.mp4`;
    const entries = Object.entries(cfg.starts);
    if (kind === 'ps1') {
        return MONTAJE_PS1.replace(/__TITULO__/g, () => `'${file.replace(/'/g, "''")}'`)
            .replace(/__PUESTOS__/g, String(cfg.count))
            .replace(/__SEGUNDOS__/g, String(cfg.seconds))
            .replace('__INICIOS__', entries.map(([p, s]) => `${p} = ${s}`).join('; '))
            .replace(/\n/g, '\r\n');
    }
    // En el texto de arriba «%{» es «${» (para que JavaScript no lo interprete).
    return MONTAJE_SH.replace(/%\{/g, '$' + '{')
        .replace(/__TITULO__/g, () => `'${file.replace(/'/g, "'\\''")}'`)
        .replace(/__PUESTOS__/g, String(cfg.count))
        .replace(/__SEGUNDOS__/g, String(cfg.seconds))
        .replace('__INICIOS__', entries.map(([p, s]) => `${p}) echo ${s};; `).join(''));
}

// Lanzador de doble clic para Windows: un .ps1 con doble clic se abre en el
// Bloc de notas, y «Ejecutar con PowerShell» puede fallar por la directiva de
// ejecución o porque el archivo viene «de Internet». El .bat lo evita todo.
const MONTAJE_BAT = [
    '@echo off',
    'cd /d "%~dp0"',
    'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0montar-video.ps1"',
    'if errorlevel 1 pause',
    ''
].join('\r\n');

function setMontajeOption(field, value) {
    plantillas[field] = value === '' ? '' : Number(value);
    savePlantillas();
    renderMontaje();
}

function renderMontaje() {
    const box = document.getElementById('plantillasMontaje');
    if (!box) return;
    box.hidden = !plantillas.rows.length;
    if (!plantillas.rows.length) return;
    const cfg = montajeConfig();
    const count = document.getElementById('montajeCount'),
        seconds = document.getElementById('montajeSeconds');
    count.max = plantillasTopCount();
    count.value = cfg.count;
    seconds.value = cfg.seconds;
    const total = Math.round(15 + cfg.rows.length * cfg.seconds + 15);
    document.getElementById('montajeResumen').textContent =
        `Del puesto ${cfg.count} al 1 · ${cfg.seconds} s por puesto · unos ${Math.floor(total / 60)} min ${String(total % 60).padStart(2, '0')} s con la intro y el outro.`;
}

async function fetchBytes(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`No se pudo cargar ${url.split('/').pop()}`);
    return new Uint8Array(await res.arrayBuffer());
}

// Guarda en una carpeta (Chrome/Edge) o, si no se puede, en un ZIP.
async function prepararMontaje() {
    if (!plantillas.rows.length) return;
    const cfg = montajeConfig();
    let dir = null;
    if (typeof window.showDirectoryPicker === 'function') {
        try {
            dir = await window.showDirectoryPicker({ id: 'otaku-hub-videos', mode: 'readwrite', startIn: 'desktop' });
        } catch (e) {
            if (e && e.name === 'AbortError') return;
            dir = null;
        }
    }
    const btn = document.getElementById('btn-montaje');
    const label = btn.textContent;
    btn.disabled = true;
    try {
        const enc = new TextEncoder();
        const files = [];
        for (let i = 0; i < cfg.rows.length; i++) {
            btn.textContent = `Plantilla ${i + 1}/${cfg.rows.length}… ⏳`;
            const blob = await plantillaBlob(cfg.rows[i]);
            files.push({ name: `plantillas/${plantillaFileName(cfg.rows[i])}`, data: new Uint8Array(await blob.arrayBuffer()) });
        }
        btn.textContent = 'Intro y outro… ⏳';
        const [intro, outro] = await Promise.all([fetchBytes(MONTAJE_ASSETS.intro), fetchBytes(MONTAJE_ASSETS.outro)]);
        files.push({ name: 'intro.mp4', data: intro }, { name: 'outro.mp4', data: outro });
        // PowerShell 5 lee bien las tildes solo si el archivo lleva BOM UTF-8.
        files.push({ name: 'montar-video.ps1', data: enc.encode('﻿' + buildMontajeScript('ps1', cfg)) });
        files.push({ name: 'MONTAR VIDEO.bat', data: enc.encode(MONTAJE_BAT) });
        files.push({ name: 'montar-video.sh', data: enc.encode(buildMontajeScript('sh', cfg)) });
        if (dir) {
            const sub = await dir.getDirectoryHandle('plantillas', { create: true });
            for (const f of files) {
                const [folder, name] = f.name.includes('/') ? [sub, f.name.split('/')[1]] : [dir, f.name];
                const handle = await folder.getFileHandle(name, { create: true });
                const w = await handle.createWritable();
                await w.write(f.data);
                await w.close();
            }
            toast(`Montaje preparado en "${dir.name}". Ahora haz doble clic en «MONTAR VIDEO.bat».`, {
                type: 'success'
            });
        } else {
            downloadBlob(makeZip(files), `${plantillasBaseName()} - montaje.zip`);
            toast('Descomprime el ZIP dentro de la carpeta de los vídeos y haz doble clic en «MONTAR VIDEO.bat».', { type: 'success' });
        }
    } catch (e) {
        toast(`No se pudo preparar el montaje. ${e.message || ''}`.trim(), { type: 'error' });
    } finally {
        btn.disabled = false;
        btn.textContent = label;
    }
}
