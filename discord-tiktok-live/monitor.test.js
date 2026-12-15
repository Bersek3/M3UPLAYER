import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkLives, openStore, usernameOf } from './monitor.js';

test('alerts only on a confirmed start and remembers it after reopening the store', async t => {
    const dir = mkdtempSync(join(tmpdir(), 'discord-live-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'streamers.json');
    let store = openStore(file);
    store.add('guild', usernameOf(' @Streamer '), 'channel');
    const sent = [];
    const errors = [];
    const poll = probe => checkLives(store, probe, entry => sent.push(entry.channel), (_, error) => errors.push(error));
    await poll(() => true);
    assert.deepEqual(sent, []);
    await poll(() => false);
    await poll(() => true);
    assert.deepEqual(sent, ['channel']);
    store = openStore(file);
    await poll(() => { throw new Error('HTTP error'); });
    await poll(() => true);
    assert.deepEqual(sent, ['channel']);
    assert.equal(errors.length, 1);
    await poll(() => false);
    await poll(() => true);
    assert.deepEqual(sent, ['channel', 'channel']);
    assert.equal(store.remove('guild', 'streamer'), true);
    assert.deepEqual(openStore(file).list(), []);
});

test('rejects invalid usernames', () => {
    for (const name of ['https://example.com', 'a/b', '@everyone!', 'streamer.']) {
        assert.throws(() => usernameOf(name));
    }
});
