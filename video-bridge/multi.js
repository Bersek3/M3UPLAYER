'use strict';
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { ffmpegArgs, createHandler } = require('./server');
const manualWidths = { 480: 854, 720: 1280, 1080: 1920 };

function sourceId(url) { return crypto.createHash('sha256').update(url).digest('hex').slice(0, 24); }

function readChannels(text) {
    let name = '';
    const channels = new Map();
    for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/).map(line => line.trim())) {
        if (line.startsWith('#EXTINF:')) name = line.slice(line.lastIndexOf(',') + 1).trim();
        else if (/^https?:\/\//i.test(line)) {
            const url = new URL(line);
            if (url.username || url.password) throw new Error('La lista contiene credenciales HTTP incrustadas no admitidas');
            channels.set(sourceId(url.href), { name: name || 'Canal', url: url.href });
            name = '';
        }
    }
    return channels;
}

function conversionArgs(url, dir, session, { width = 640, fps = 25, lowLatency = false, singleField = false, adaptive = false, copyVideo = false, height } = {}) {
    const args = ffmpegArgs(url, dir, session);
    if (copyVideo && !adaptive) {
        args[args.indexOf('-rw_timeout') + 1] = '6000000';
        args[args.indexOf('-reconnect_delay_max') + 1] = '2';
        const hls = args.slice(args.indexOf('-af'));
        hls[hls.indexOf('-hls_flags') + 1] = 'delete_segments+independent_segments+temp_file+append_list+omit_endlist';
        // Keep the original H.264 frames and convert the source's MP2 audio for browsers.
        return [...args.slice(0, args.indexOf('-vf')), '-c:v', 'copy', ...hls];
    }
    if (adaptive) {
        args[args.indexOf('-rw_timeout') + 1] = '6000000';
        args[args.indexOf('-reconnect_delay_max') + 1] = '2';
        const filter = singleField ? 'field=top' : 'yadif=mode=send_frame:parity=auto:deint=interlaced';
        const height = singleField ? "'trunc(ow*ih/iw)*2'" : '-2';
        const graph = copyVideo
            ? `[0:v]${filter},scale=${width}:${height}:flags=fast_bilinear,setsar=1[lo]`
            : `[0:v]${filter},scale=${width}:${height}:flags=fast_bilinear,setsar=1,split[hi][l];[l]scale=480:-2:flags=fast_bilinear[lo]`;
        return [
            ...args.slice(0, args.indexOf('-i')), '-dts_delta_threshold', '2', '-threads', '2', '-i', url,
            '-filter_complex_threads', '1',
            '-filter_complex', graph,
            '-map', copyVideo ? '0:v:0' : '[hi]', '-map', '0:a:0', '-map', '[lo]', '-map', '0:a:0',
            '-c:v', 'libx264', '-preset', 'ultrafast', '-threads:v', '1', '-pix_fmt', 'yuv420p',
            ...(copyVideo ? ['-c:v:0', 'copy'] : []),
            '-crf', '23', '-maxrate:v:0', '2000k', '-bufsize:v:0', '3000k',
            '-maxrate:v:1', copyVideo ? '2000k' : '540k', '-bufsize:v:1', copyVideo ? '3000k' : '720k',
            '-g', '60', '-keyint_min', '60', '-sc_threshold', '0',
            '-force_key_frames:v:0', 'expr:gte(t,n_forced*2)',
            '-force_key_frames:v:1', 'expr:gte(t,n_forced*2)',
            '-af', 'aresample=48000:async=1', '-c:a', 'aac', '-b:a', '96k', '-ac', '2',
            '-f', 'hls', '-hls_time', '2', '-hls_list_size', '28', '-hls_delete_threshold', '15',
            '-hls_start_number_source', 'epoch',
            '-hls_flags', 'delete_segments+independent_segments+temp_file+append_list+omit_endlist',
            '-master_pl_name', 'index.m3u8', '-var_stream_map', 'v:0,a:0,name:high v:1,a:1,name:low',
            '-hls_segment_filename', path.join(dir, `segment-${session}-%v-%09d.ts`),
            path.join(dir, '%v.m3u8')
        ];
    }
    const scaleFlags = lowLatency ? ':flags=fast_bilinear' : '';
    const widthFilter = `scale=w='min(${width},iw)':h=-2${scaleFlags}`;
    args[args.indexOf('-vf') + 1] = height
        ? `yadif=mode=send_frame:parity=auto:deint=interlaced,fps=${fps},scale=${width}:${height}:flags=fast_bilinear,setsar=1`
        : singleField
        ? `field=top,fps=${fps},scale=w=${width}:h='trunc(ow*ih/iw)*2'${scaleFlags},setsar=1`
        : `bwdif=mode=send_frame:parity=auto:deint=interlaced,fps=${fps},${widthFilter}`;
    args[args.indexOf('-g') + 1] = String(fps * 2);
    args[args.indexOf('-keyint_min') + 1] = String(fps * 2);
    if (width >= 1280) {
        args[args.indexOf('-crf') + 1] = '21';
        args[args.indexOf('-maxrate') + 1] = width >= 1920 ? '6000k' : '4000k';
        args[args.indexOf('-bufsize') + 1] = width >= 1920 ? '12000k' : '8000k';
    }
    args.splice(args.indexOf('-i'), 0, '-filter_threads', '1');
    args.splice(args.indexOf('-preset'), 0, '-threads', '2');
    if (lowLatency) {
        args.splice(args.indexOf('-i'), 0, '-threads', '2');
        args.splice(args.indexOf('-pix_fmt'), 0, '-tune', 'zerolatency');
    }
    return args;
}

async function resolveSource(source) {
    const url = new URL(source);
    if (url.hostname !== 'rudo.video' || !/^\/live\/[a-z0-9_-]+\/?$/i.test(url.pathname)) return source;
    const response = await fetch(source, { signal: AbortSignal.timeout(10000), redirect: 'error' });
    if (!response.ok) throw new Error('No se pudo resolver el reproductor de origen');
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
        while (size < 256 * 1024) {
            const { value, done } = await reader.read();
            if (done) break;
            chunks.push(value); size += value.length;
        }
    } finally { await reader.cancel(); }
    const match = Buffer.concat(chunks).toString('utf8').match(/\bvar\s+streamURL\s*=\s*['"]([^'"\r\n]+)['"]/);
    if (!match) throw new Error('El reproductor no publica una señal directa');
    const target = new URL(match[1]);
    if (target.protocol !== 'https:' || target.username || target.password) throw new Error('Señal de origen no compatible');
    return target.href;
}

function createMultiBridge({ channels, ffmpeg = 'ffmpeg', maxSessions = 2, idleMs = 45000,
    origins = [], spawnProcess = spawn, resolve = resolveSource, rootDir, videoWidth = 640, videoFps = 25, channelProfiles = {} } = {}) {
    if (!(channels instanceof Map) || !channels.size) throw new Error('La lista de canales está vacía');
    if (!Number.isInteger(maxSessions) || maxSessions < 1 || maxSessions > 8) throw new Error('MAX_SESSIONS debe estar entre 1 y 8');
    if (!Number.isInteger(videoWidth) || videoWidth < 320 || videoWidth > 1920 || videoWidth % 2 || ![25, 30].includes(videoFps)) throw new Error('Perfil de video inválido: ancho par entre 320 y 1920, FPS 25 o 30');
    for (const [id, profile] of Object.entries(channelProfiles)) {
        if (!channels.has(id) || !profile || !Number.isInteger(profile.width) || profile.width < 320 || profile.width > 1920 || profile.width % 2 || ![25, 30].includes(profile.fps) ||
            (profile.lowLatency !== undefined && typeof profile.lowLatency !== 'boolean') ||
            (profile.singleField !== undefined && typeof profile.singleField !== 'boolean') ||
            (profile.copyVideo !== undefined && typeof profile.copyVideo !== 'boolean') ||
            (profile.adaptive !== undefined && (typeof profile.adaptive !== 'boolean' || (profile.adaptive && profile.width <= 480)))) {
            throw new Error('Perfil de canal inválido');
        }
    }
    const root = rootDir || fs.mkdtempSync(path.join(os.tmpdir(), 'm3u-multi-'));
    const sessions = new Map();
    let serial = Date.now(), closed = false;

    function dispose(id) {
        const session = sessions.get(id);
        if (!session) return;
        sessions.delete(id); session.disposed = true;
        session.child?.kill('SIGTERM');
        if (session.child) {
            const killer = setTimeout(() => session.child.kill('SIGKILL'), 2000);
            killer.unref(); session.child.once('exit', () => clearTimeout(killer));
        }
        const remove = () => {
            if (path.resolve(session.dir).startsWith(path.resolve(root) + path.sep)) fs.rm(session.dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }, () => {});
        };
        if (session.child && session.child.exitCode === null) session.child.once('exit', remove);
        else remove();
    }

    function start(id, sourceId = id, quality) {
        const profile = quality
            ? { width: manualWidths[quality], height: Number(quality), fps: 25 }
            : channelProfiles[id] || { width: videoWidth, fps: videoFps };
        const recoverInPlace = profile.adaptive || profile.copyVideo;
        let session = sessions.get(id);
        if (session) {
            let modified = 0;
            try { modified = fs.statSync(path.join(session.dir, profile.adaptive ? 'low.m3u8' : 'index.m3u8')).mtimeMs; } catch {}
            const hasNewMedia = modified >= session.started;
            const limit = recoverInPlace ? (hasNewMedia ? 12000 : 22000) : 45000;
            if (Date.now() - Math.max(modified, session.started) > limit) {
                session.failed = true;
                if (recoverInPlace && session.child?.exitCode === null && !session.child.signalCode) session.child.kill('SIGKILL');
            }
            session.touched = Date.now();
            if (recoverInPlace && session.failed) {
                if (Date.now() < (session.retryAt || 0)) return session;
                if (session.child?.exitCode === null && !session.child.signalCode && session.child.pid) return session;
                session.child = null;
                session.started = Date.now();
                session.failed = false;
                session.failure = null;
                launch(session, sourceId, profile);
                return session;
            }
        }
        if (session?.failed) { dispose(id); session = null; }
        if (session) { session.touched = Date.now(); return session; }
        if (sessions.size >= maxSessions) {
            const oldest = [...sessions].sort((a, b) => a[1].touched - b[1].touched)[0];
            if (channelProfiles[oldest[0]]?.adaptive && Date.now() - oldest[1].touched < 7000) return null;
            dispose(oldest[0]);
        }
        const dir = fs.mkdtempSync(path.join(root, id + '-'));
        session = { dir, touched: Date.now(), started: Date.now(), disposed: false, failed: false, child: null, serial: ++serial };
        sessions.set(id, session);
        launch(session, sourceId, profile);
        return session;
    }

    function launch(session, id, profile) {
        const failed = () => {
            if (session.disposed) return;
            session.failed = true;
            session.retryAt = Date.now() + 1200;
        };
        Promise.resolve().then(() => resolve(channels.get(id).url)).then(url => {
            if (closed || session.disposed) return;
            const child = spawnProcess(ffmpeg, conversionArgs(url, session.dir, session.serial, profile), { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
            session.child = child;
            let diagnostic = '';
            child.stderr?.on('data', chunk => {
                diagnostic = (diagnostic + chunk.toString()).slice(-4096);
                const http = /(?:Server returned|HTTP error)\s+(400|401|403|404|410)\b/i.exec(diagnostic);
                if (http) session.failure = { code: `SOURCE_HTTP_${http[1]}`, error: `El enlace original respondió HTTP ${http[1]}. Necesita una dirección vigente del proveedor.` };
                else if (/Failed to resolve hostname|Name or service not known|No such host is known/i.test(diagnostic)) {
                    session.failure = { code: 'SOURCE_DNS', error: 'El dominio de la señal no se pudo resolver. Actualiza el enlace de origen.' };
                }
            });
            child.once('error', failed);
            child.once('exit', failed);
        }).catch(failed);
    }

    const cleanup = setInterval(() => {
        for (const [id, session] of sessions) if (Date.now() - session.touched > idleMs) dispose(id);
    }, Math.min(10000, idleMs));
    cleanup.unref();

    async function handler(req, res) {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        const origin = req.headers.origin;
        if (origin && !origins.includes(origin)) { res.writeHead(403); return res.end('Origin not allowed'); }
        if (origin) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); }
        res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
        if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
        if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405); return res.end(); }
        if (req.url === '/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ running: true, channels: channels.size, sessions: sessions.size })); }
        const match = /^\/live\/([a-f0-9]{24})\/(?:(480|720|1080)\/)?((?:index|high|low)\.m3u8|segment-\d+-(?:(?:high|low)-)?\d+\.ts)$/.exec(req.url);
        if (!match || !channels.has(match[1])) { res.writeHead(404); return res.end('Channel not configured'); }
        const [, sourceId, quality, file] = match;
        if (quality && channelProfiles[sourceId]?.manualQualities !== true) {
            res.writeHead(404); return res.end('Quality not configured');
        }
        const id = quality ? sourceId + '-' + quality : sourceId;
        const adaptive = !quality && Boolean(channelProfiles[sourceId]?.adaptive);
        const copyVideo = !quality && channelProfiles[sourceId]?.copyVideo;
        const recoverInPlace = adaptive || copyVideo;
        const playlist = file.endsWith('.m3u8');
        let session = sessions.get(id);
        if (playlist) {
            session = start(id, sourceId, quality);
            if (!session) { res.writeHead(503, { 'Retry-After': '2' }); return res.end('Conversor ocupado'); }
        }
        if (!session || session.disposed) { res.writeHead(404); return res.end('Session expired'); }
        session.touched = Date.now();
        if (playlist) {
            const deadline = Date.now() + 35000;
            let ready = false;
            while (!res.destroyed && !session.disposed && Date.now() < deadline) {
                try {
                    const media = adaptive && file === 'index.m3u8' ? ['high.m3u8', 'low.m3u8'] : [file];
                    if (media.every(name => (fs.readFileSync(path.join(session.dir, name), 'utf8').match(/^#EXTINF:/gm) || []).length >= 2) &&
                        fs.existsSync(path.join(session.dir, file))) { ready = true; break; }
                } catch {}
                if (session.failed) break;
                await new Promise(resolve => setTimeout(resolve, 200));
            }
            if (res.destroyed) return;
            if ((!ready || !recoverInPlace) && session.failed && session.failure && !session.disposed) {
                res.writeHead(503, { 'Content-Type': 'application/json', 'Retry-After': '3' });
                return res.end(JSON.stringify(session.failure));
            }
            if (!ready || session.disposed || (session.failed && !recoverInPlace)) { res.writeHead(503, { 'Retry-After': '3' }); return res.end('El origen no produjo video compatible; comprueba su disponibilidad.'); }
        }
        const localRequest = Object.create(req);
        localRequest.url = '/live/' + file;
        return createHandler(session.dir, origin || origins[0] || 'http://127.0.0.1:3000',
            adaptive, copyVideo)(localRequest, res);
    }

    function close() { closed = true; clearInterval(cleanup); for (const id of [...sessions.keys()]) dispose(id); }
    return { handler: (req, res) => handler(req, res).catch(() => { if (!res.headersSent) res.writeHead(503); if (!res.destroyed) res.end('Video not ready'); }), close, sessions, root };
}

if (require.main === module) {
    const file = process.env.SOURCE_PLAYLIST || path.join(__dirname, '..', 'playlists', 'chile-sin-credenciales.m3u');
    const channels = readChannels(fs.readFileSync(file, 'utf8'));
    const profileFile = process.env.BRIDGE_CHANNEL_PROFILES || path.join(__dirname, 'channel-profiles.local.json');
    const channelProfiles = fs.existsSync(profileFile) ? JSON.parse(fs.readFileSync(profileFile, 'utf8')) : {};
    const port = Number(process.env.BRIDGE_PORT || process.env.PORT || 10000);
    const origins = (process.env.ALLOWED_ORIGINS || 'http://127.0.0.1:3000,http://localhost:3000,https://m3u-player-one.vercel.app,https://appassets.androidplatform.net').split(',').map(value => new URL(value.trim()).origin);
    const bridge = createMultiBridge({ channels, ffmpeg: process.env.FFMPEG_PATH, maxSessions: Number(process.env.MAX_SESSIONS || 2), origins,
        videoWidth: Number(process.env.BRIDGE_VIDEO_WIDTH || 640), videoFps: Number(process.env.BRIDGE_VIDEO_FPS || 25), channelProfiles });
    const server = http.createServer(bridge.handler);
    server.listen(port, process.env.BRIDGE_HOST || '127.0.0.1', () => console.log(`Conversor listo: ${channels.size} canales, puerto ${port}`));
    const stop = () => { bridge.close(); server.close(); };
    process.on('SIGTERM', stop); process.on('SIGINT', stop);
}

module.exports = { sourceId, readChannels, conversionArgs, createMultiBridge };
