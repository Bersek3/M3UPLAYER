import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openSongs } from './canciones.js';
import { youtubeId } from './youtube.js';

test('accepts supported YouTube video links and rejects links on other hosts', () => {
    assert.equal(youtubeId('https://youtu.be/dQw4w9WgXcQ?t=3'), 'dQw4w9WgXcQ');
    assert.equal(youtubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.equal(youtubeId('https://www.youtube.com.example.test/watch?v=dQw4w9WgXcQ'), null);
});

test('one song and one movable vote per round, including after restart', t => {
    const dir = mkdtempSync(join(tmpdir(), 'laubot-songs-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'songs.json');
    let store = openSongs(file);
    const a = store.add('g', 'u1', 'Primera');
    const b = store.add('g', 'u2', 'Segunda');
    assert.throws(() => store.add('g', 'u1', 'Otra'), /Ya recomendaste/);
    store.vote('g', 'u1', a.id);
    store.vote('g', 'u1', b.id);
    store.vote('g', 'u1', b.id);
    store = openSongs(file);
    assert.deepEqual(store.top('g').map(song => [song.title, song.votes]), [['Segunda', 1], ['Primera', 0]]);
    assert.deepEqual(store.top('other'), []);
    assert.equal(store.remove('g', 'u2').id, b.id);
    assert.throws(() => store.vote('g', 'u1', b.id), /retirada/);
    assert.deepEqual(store.top('g').map(song => [song.title, song.votes]), [['Primera', 0]]);
    assert.ok(store.add('g', 'u2', 'Reemplazo').id);
    store.vote('g', 'u1', a.id);
    store.reset('g');
    assert.throws(() => store.vote('g', 'u1', a.id), /ronda anterior/);
    assert.ok(store.add('g', 'u1', 'Otra').id);
});
