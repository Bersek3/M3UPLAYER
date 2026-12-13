const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { once, EventEmitter } = require('node:events');
const { sourceId, readChannels, conversionArgs, createMultiBridge } = require('./multi');

test('only configured playlist sources receive stable opaque IDs', () => {
    const channels = readChannels('#EXTM3U\n#EXTINF:-1,Canal\nhttp://example.test:8000/play/a0\n');
    assert.equal(channels.size, 1);
    assert.equal(channels.get(sourceId('http://example.test:8000/play/a0')).name, 'Canal');
    assert.match([...channels.keys()][0], /^[a-f0-9]{24}$/);
});

test('conversion deinterlaces and emits browser-compatible H264 and AAC with bounded threads', () => {
    const args = conversionArgs('http://example.test/play/a', '/tmp/output', 1);
    assert.match(args[args.indexOf('-vf') + 1], /^bwdif=.*fps=25,scale=w='min\(640,iw\)'/);
    assert.equal(args[args.indexOf('-g') + 1], '50');
    assert.equal(args[args.indexOf('-c:v') + 1], 'libx264');
    assert.equal(args[args.indexOf('-c:a') + 1], 'aac');
    assert.equal(args[args.indexOf('-threads') + 1], '2');
});

test('original-quality mode preserves the video and converts only audio', () => {
    const args = conversionArgs('http://example.test/play/a', '/tmp/output', 1, { copyVideo: true });
    assert.equal(args[args.indexOf('-c:v') + 1], 'copy');
    for (const option of ['-vf', '-filter_complex', '-maxrate', '-r']) assert.ok(!args.includes(option));
    assert.equal(args[args.indexOf('-c:a') + 1], 'aac');
    assert.match(args[args.indexOf('-hls_flags') + 1], /append_list/);
});

test('the original rendition bypasses the filter used for compatible playback', () => {
    const args = conversionArgs('http://example.test/play/a', '/tmp/output', 1,
        { copyVideo: true, adaptive: true, width: 960, singleField: true });
    assert.equal(args[args.indexOf('-c:v:0') + 1], 'copy');
    assert.equal(args[args.indexOf('-map') + 1], '0:v:0');
    assert.match(args[args.indexOf('-filter_complex') + 1], /scale=960:.*\[lo\]$/);
    assert.ok(args.includes('v:0,a:0,name:high v:1,a:1,name:low'));
});

async function fixture(t, maxSessions = 2, failureText, channelProfiles = {}) {
    const channels = readChannels(['#EXTM3U', ...['a', 'b', 'c'].flatMap(id => [`#EXTINF:-1,${id}`, `http://example.test:8000/play/${id}`])].join('\n'));
    const children = [];
    const bridge = createMultiBridge({ channels, maxSessions, channelProfiles, origins: ['https://player.example'], resolve: async url => url,
        spawnProcess(_, args) {
            const child = new EventEmitter();
            child.args = args;
            child.stderr = new EventEmitter(); child.exitCode = null;
            child.kill = () => { child.exitCode = 0; child.emit('exit', 0); };
            children.push(child);
            if (failureText) {
                queueMicrotask(() => {
                    child.stderr.emit('data', Buffer.from(failureText));
                    child.exitCode = 1; child.emit('exit', 1);
                });
                return child;
            }
            const dir = path.dirname(args.at(-1));
            if (args.includes('-var_stream_map')) {
                fs.writeFileSync(path.join(dir, 'index.m3u8'), '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2600000\nhigh.m3u8\n');
                for (const level of ['high', 'low']) {
                    fs.writeFileSync(path.join(dir, level + '.m3u8'), `#EXTM3U\n#EXTINF:2,\nsegment-1-${level}-1.ts\n#EXTINF:2,\nsegment-1-${level}-2.ts\n`);
                    fs.writeFileSync(path.join(dir, `segment-1-${level}-1.ts`), Buffer.alloc(188, 0x47));
                }
                return child;
            }
            fs.writeFileSync(path.join(dir, 'index.m3u8'), '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nsegment-1-1.ts\n#EXTINF:2,\nsegment-1-2.ts\n');
            fs.writeFileSync(path.join(dir, 'segment-1-1.ts'), Buffer.alloc(188, 0x47));
            return child;
        } });
    const server = http.createServer(bridge.handler);
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    t.after(async () => {
        bridge.close(); server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    });
    return { bridge, children, channels, base: `http://127.0.0.1:${server.address().port}` };
}

test('announces a conservative bandwidth for the copied original rendition', async t => {
    const id = sourceId('http://example.test:8000/play/a');
    const { base } = await fixture(t, 2, undefined, { [id]: { width: 960, fps: 30, copyVideo: true, adaptive: true } });
    const response = await fetch(`${base}/live/${id}/index.m3u8`);
    const manifest = await response.text();
    assert.match(manifest, /BANDWIDTH=12000000\nhigh\.m3u8/);
    assert.match(manifest, /BANDWIDTH=800000\nlow\.m3u8/);
});

test('serves converted manifests and segments without accepting arbitrary URLs', async t => {
    const { base, children, channels } = await fixture(t);
    const id = [...channels.keys()][0];
    const response = await fetch(`${base}/live/${id}/index.m3u8`, { headers: { Origin: 'https://player.example' } });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /#EXTM3U/);
    assert.equal(response.headers.get('access-control-allow-origin'), 'https://player.example');
    assert.equal((await fetch(`${base}/live/${id}/segment-1-1.ts`)).status, 200);
    assert.equal((await fetch(`${base}/live/${'f'.repeat(24)}/index.m3u8`)).status, 404);
    assert.equal((await fetch(`${base}/?url=http://127.0.0.1`)).status, 404);
    assert.equal((await fetch(`${base}/live/${id}/index.m3u8`, { headers: { Origin: 'https://other.example' } })).status, 403);
    assert.equal(children.length, 1);
});

test('starts only the selected manual quality and shares it across viewers', async t => {
    const id = sourceId('http://example.test:8000/play/a');
    const { base, children, channels } = await fixture(t, 2, undefined, {
        [id]: { width: 960, fps: 30, manualQualities: true }
    });
    const url = `${base}/live/${id}/1080`;
    const manifests = await Promise.all([fetch(url + '/index.m3u8'), fetch(url + '/index.m3u8')]);
    for (const manifest of manifests) assert.equal(manifest.status, 200);
    assert.equal(children.length, 1);
    assert.match(children[0].args[children[0].args.indexOf('-vf') + 1], /scale=1920:1080/);
    assert.equal((await fetch(url + '/segment-1-1.ts')).status, 200);
    const other = [...channels.keys()].find(key => key !== id);
    assert.equal((await fetch(`${base}/live/${other}/1080/index.m3u8`)).status, 404);
});

test('confirmed origin 404 is returned as a safe cause with CORS instead of an endless load', async t => {
    const { base, channels } = await fixture(t, 2, 'Error opening http://user:secret@example.test:8000/live: Server returned 404 Not Found');
    const id = [...channels.keys()][0];
    const response = await fetch(`${base}/live/${id}/index.m3u8`, { headers: { Origin: 'https://player.example' } });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('access-control-allow-origin'), 'https://player.example');
    const result = await response.json();
    assert.equal(result.code, 'SOURCE_HTTP_404');
    assert.ok(!JSON.stringify(result).includes('secret'));
    assert.ok(!JSON.stringify(result).includes('example.test'));
});

test('higher resolution remains configurable with matching two-second keyframes', () => {
    const args = conversionArgs('http://example.test/play/a', '/tmp/output', 1, { width: 960, fps: 30 });
    assert.match(args[args.indexOf('-vf') + 1], /fps=30,scale=w='min\(960,iw\)'/);
    assert.equal(args[args.indexOf('-g') + 1], '60');
});

test('the low-latency profile keeps progressive H.264 and AAC with the faster scaler', () => {
    const args = conversionArgs('http://example.test/play/a', '/tmp/output', 1, { width: 1280, lowLatency: true });
    assert.equal(args[args.indexOf('-c:v') + 1], 'libx264');
    assert.equal(args[args.indexOf('-c:a') + 1], 'aac');
    assert.match(args[args.indexOf('-vf') + 1], /bwdif=.*min\(1280,iw\).*fast_bilinear/);
    assert.equal(args[args.indexOf('-tune') + 1], 'zerolatency');
    assert.equal(args[args.indexOf('-f') + 1], 'hls');
});

test('a channel quality override changes only that channel', async t => {
    const id = sourceId('http://example.test:8000/play/b');
    const { base, children } = await fixture(t, 2, null, { [id]: { width: 1920, fps: 25 } });
    assert.equal((await fetch(`${base}/live/${id}/index.m3u8`)).status, 200);
    const other = sourceId('http://example.test:8000/play/a');
    assert.equal((await fetch(`${base}/live/${other}/index.m3u8`)).status, 200);
    assert.match(children[0].args[children[0].args.indexOf('-vf') + 1], /min\(1920,iw\)/);
    assert.equal(children[0].args[children[0].args.indexOf('-maxrate') + 1], '6000k');
    assert.match(children[1].args[children[1].args.indexOf('-vf') + 1], /min\(640,iw\)/);
    assert.equal(children[1].args[children[1].args.indexOf('-maxrate') + 1], '2500k');
});

test('invalid channel overrides fail before starting conversion', () => {
    const id = sourceId('http://example.test/a');
    const channels = new Map([[id, { url: 'http://example.test/a' }]]);
    for (const profile of [{ width: 99999, fps: 25 }, { width: 1280, fps: 60 }, { width: '1920', fps: 25 }, { width: 1280, fps: 30, lowLatency: 'true' }]) {
        assert.throws(() => createMultiBridge({ channels, channelProfiles: { [id]: profile } }), /Perfil de canal inválido/);
    }
});

test('viewers share one conversion and capacity evicts the least recently requested source', async t => {
    const { base, children, channels, bridge } = await fixture(t);
    const ids = [...channels.keys()];
    for (const id of [ids[0], ids[0], ids[1], ids[2]]) assert.equal((await fetch(`${base}/live/${id}/index.m3u8`)).status, 200);
    assert.equal(children.length, 3);
    assert.equal(children[0].exitCode, 0);
    assert.equal(bridge.sessions.size, 2);
});

test('adaptive playlists share a process and an active conversion survives another channel request', async t => {
    const id = sourceId('http://example.test:8000/play/a');
    const { base, children, channels } = await fixture(t, 1, null, { [id]: { width: 960, fps: 30, adaptive: true } });
    const url = `${base}/live/${id}/`;
    const master = await fetch(url + 'index.m3u8');
    assert.equal(master.status, 200);
    assert.match(await master.text(), /low\.m3u8[\s\S]*high\.m3u8/);
    assert.equal((await fetch(url + 'low.m3u8')).status, 200);
    assert.equal((await fetch(url + 'segment-1-high-1.ts')).status, 200);
    assert.equal((await fetch(`${base}/live/${[...channels.keys()][1]}/index.m3u8`)).status, 503);
    assert.equal(children.length, 1);
    children[0].exitCode = 1;
    children[0].emit('exit', 1);
    assert.equal((await fetch(url + 'low.m3u8')).status, 200);
    assert.equal((await fetch(url + 'segment-1-low-1.ts')).status, 200);
});
