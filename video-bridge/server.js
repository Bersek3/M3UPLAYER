'use strict';
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

function ffmpegArgs(source, dir, session) {
    return ['-hide_banner', '-loglevel', 'error', '-nostdin',
        '-progress', 'pipe:1', '-stats_period', '15',
        '-rw_timeout', '15000000', '-reconnect', '1', '-reconnect_streamed', '1',
        '-reconnect_delay_max', '5', '-user_agent', 'VLC/3.0.21',
        '-fflags', '+genpts+discardcorrupt', '-i', source,
        '-map', '0:v:0', '-map', '0:a:0?',
        '-vf', "fps=30,scale=w='min(960,iw)':h=-2", '-c:v', 'libx264', '-preset', 'ultrafast',
        '-pix_fmt', 'yuv420p', '-crf', '23', '-maxrate', '2500k', '-bufsize', '5000k',
        '-g', '60', '-keyint_min', '60', '-sc_threshold', '0',
        '-force_key_frames', 'expr:gte(t,n_forced*2)',
        // Fill timestamp gaps with silence; async=1 avoids stretching speech to catch up.
        '-af', 'aresample=48000:async=1',
        '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-ar', '48000',
        '-f', 'hls', '-hls_time', '2', '-hls_list_size', '30', '-hls_delete_threshold', '10',
        '-hls_start_number_source', 'epoch',
        '-hls_flags', 'delete_segments+independent_segments+temp_file+discont_start',
        '-hls_segment_filename', path.join(dir, `segment-${session}-%09d.ts`),
        path.join(dir, 'index.m3u8')];
}

function createHandler(dir, allowedOrigin, adaptive = false, originalRendition = false) {
    return (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        if (req.url === '/health') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end('{"service":"running"}');
        }
        if (req.headers.origin && req.headers.origin !== allowedOrigin) {
            res.writeHead(403); return res.end('Origin not allowed');
        }
        res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
        if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
        if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405); return res.end(); }
        // Fixed output files only: this service never accepts arbitrary source URLs.
        const match = (adaptive
            ? /^\/live\/((?:index|high|low)\.m3u8|segment-\d+-(?:high|low)-\d+\.ts)$/
            : /^\/live\/(index\.m3u8|segment-\d+-\d+\.ts)$/).exec(req.url);
        if (!match) { res.writeHead(404); return res.end('Not found'); }
        const filename = path.join(dir, match[1]);
        const playlist = match[1].endsWith('.m3u8');
        fs.stat(filename, (error, stat) => {
            if (error || !stat.isFile()) {
                res.setHeader('Retry-After', '3');
                res.writeHead(playlist ? 503 : 404);
                return res.end('Video not ready');
            }
            if (playlist && !(adaptive && match[1] === 'index.m3u8') && Date.now() - stat.mtimeMs > (adaptive ? 55000 : 30000)) {
                res.writeHead(503); return res.end('Upstream video stalled');
            }
            if (playlist) {
                // FFmpeg replaces the manifest atomically; read one snapshot before sizing it.
                return fs.readFile(filename, (readError, body) => {
                    if (readError) { res.writeHead(503); return res.end('Video not ready'); }
                    if (originalRendition && match[1] === 'index.m3u8') {
                        // FFmpeg only counts audio when the copied video has no declared bitrate.
                        const manifest = body.toString('utf8').replace(
                            /(#EXT-X-STREAM-INF:BANDWIDTH=)(\d+)([^\r\n]*\r?\nhigh\.m3u8)/,
                            (_, attribute, bitrate, variant) => attribute + Math.max(Number(bitrate), 12000000) + variant
                        );
                        body = Buffer.from(manifest);
                    }
                    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Content-Length': body.length });
                    res.end(req.method === 'HEAD' ? undefined : body);
                });
            }
            const file = fs.createReadStream(filename);
            file.on('error', () => {
                if (!res.headersSent) { res.writeHead(404); res.end('Not found'); }
                else res.destroy();
            });
            file.on('open', () => {
                res.writeHead(200, { 'Content-Type': match[1].endsWith('.m3u8')
                    ? 'application/vnd.apple.mpegurl' : 'video/mp2t', 'Content-Length': stat.size });
                if (req.method === 'HEAD') { file.destroy(); res.end(); }
                else file.pipe(res);
            });
            res.on('close', () => file.destroy());
        });
    };
}

function normalizeOrigin(value) {
    const message = 'ALLOWED_ORIGIN debe ser la URL HTTPS de tu pagina, por ejemplo https://m3u-player-one.vercel.app';
    let origin;
    try { origin = new URL(String(value || '').trim()); }
    catch { throw new Error(message); }
    if (origin.protocol !== 'https:' || origin.username || origin.password ||
        origin.pathname !== '/' || origin.search || origin.hash) throw new Error(message);
    return origin.origin;
}

function main() {
    const source = new URL(process.env.SOURCE_URL || 'http://181.78.79.131:8000/play/a0q9');
    if (!['http:', 'https:'].includes(source.protocol)) throw new Error('Invalid SOURCE_URL');
    const origin = normalizeOrigin(process.env.ALLOWED_ORIGIN);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tnt-hls-'));
    let child, retryTimer, stopping = false, started = Date.now();
    function start() {
        started = Date.now();
        child = spawn(process.env.FFMPEG_PATH || 'ffmpeg', ffmpegArgs(source.href, dir, Date.now()),
            { stdio: ['ignore', 'pipe', 'pipe'] });
        // Log only numeric progress, never upstream URLs or credentials.
        let progress = '';
        let decoderErrors = 0;
        let errorLine = '';
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', chunk => {
            errorLine += chunk;
            const lines = errorLine.split(/\r?\n/);
            errorLine = lines.pop().slice(-2048);
            for (const line of lines) {
                if (/corrupt|invalid|decode|error|conceal|missing|non.monoton/i.test(line)) decoderErrors++;
            }
        });
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', chunk => {
            progress += chunk;
            const lines = progress.split(/\r?\n/);
            progress = lines.pop().slice(-1024);
            for (const line of lines) {
                const speed = /^speed=\s*(\d+(?:\.\d+)?)x$/.exec(line);
                if (speed) {
                    console.log('Video encoding speed=' + speed[1] + 'x; decoder/timestamp errors=' + decoderErrors);
                    decoderErrors = 0;
                }
            }
        });
        child.on('error', () => console.error('Could not start FFmpeg. Check installation.'));
        child.on('close', code => {
            if (!stopping) {
                console.error(`Video process stopped (${code}); retrying in 5 seconds.`);
                retryTimer = setTimeout(start, 5000);
            }
        });
    }
    // FFmpeg may be alive while the upstream stops producing usable frames.
    const watchdog = setInterval(() => {
        let modified = started;
        try { modified = fs.statSync(path.join(dir, 'index.m3u8')).mtimeMs; } catch {}
        if (Date.now() - Math.max(modified, started) > 60000) child?.kill('SIGKILL');
        // Remove leftovers from prior process sessions; keep recent segments for active viewers.
        for (const name of fs.readdirSync(dir)) {
            if (!/^segment-\d+-\d+\.ts(?:\.tmp)?$/.test(name)) continue;
            try {
                if (Date.now() - fs.statSync(path.join(dir, name)).mtimeMs > 120000) {
                    fs.unlinkSync(path.join(dir, name));
                }
            } catch {}
        }
    }, 10000);
    const server = http.createServer(createHandler(dir, origin));
    server.listen(Number(process.env.PORT || 10000), '0.0.0.0', start);
    function stop() {
        if (stopping) return;
        stopping = true;
        clearTimeout(retryTimer); clearInterval(watchdog);
        child?.kill('SIGTERM');
        server.close();
        setTimeout(() => { child?.kill('SIGKILL'); process.exit(0); }, 3000).unref();
    }
    process.on('SIGTERM', stop); process.on('SIGINT', stop);
}

if (require.main === module) main();
module.exports = { ffmpegArgs, createHandler, normalizeOrigin };
