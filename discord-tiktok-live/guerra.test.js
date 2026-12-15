import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { levelFor, monthKey, openWar, scoreMessage } from './guerra.js';

test('January points roll over at Santiago midnight while XP stays', t => {
    const dir = mkdtempSync(join(tmpdir(), 'laubot-war-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, 'guerra.json');
    const store = openWar(path);
    store.configure('g', { hero: 'h', villain: 'v' });
    const dates = ['2027-02-01T02:59:59Z', '2027-02-01T03:00:00Z'];
    for (const [index, date] of dates.entries()) {
        scoreMessage(store, { inGuild: () => true, guildId: 'g', author: { id: 'u' },
            member: { roles: { cache: new Set([index ? 'v' : 'h']) } }, createdTimestamp: Date.parse(date) });
    }
    store.save();
    const state = openWar(path).get('g');
    assert.equal(monthKey(new Date(dates[0])), '2027-01');
    assert.deepEqual(state.months, { '2027-01': { heroes: 1, villains: 0 }, '2027-02': { heroes: 0, villains: 1 } });
    assert.equal(state.xp.u, 2);
    assert.equal(levelFor(25), 1);
});
