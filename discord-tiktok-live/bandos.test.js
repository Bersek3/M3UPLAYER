import assert from 'node:assert/strict';
import test from 'node:test';
import { handleBandos } from './bandos.js';

test('only acceptance assigns the chosen faction and old buttons cannot assign a role', async () => {
    const hero = '111111111111111111';
    const villain = '222222222222222222';
    const roles = new Set();
    const member = { roles: { cache: roles, add: async role => { roles.add(role.id); } } };
    const guild = {
        id: 'guild',
        roles: { fetch: async id => ({ id, name: id === hero ? 'Héroe' : 'Villano',
            editable: true, guild, permissions: { any: () => false } }) },
        members: { me: { permissions: { has: () => true } }, fetch: async () => member }
    };
    let nextId = 1;
    async function press(customId) {
        let reply;
        await handleBandos({
            id: String(nextId++).padStart(18, '0'), customId, guild,
            isButton: () => true, isChatInputCommand: () => false, user: { id: 'user' },
            client: { user: { id: 'bot' } }, message: { author: { id: 'bot' } },
            deferReply: async () => {}, deferUpdate: async () => {},
            editReply: async value => { reply = value; }
        });
        return reply;
    }
    const initial = await press(`bandos:h:${hero}:${villain}`);
    const [oldAccept, reject] = initial.components[0].toJSON().components;
    assert.equal(initial.embeds[0].toJSON().fields.length, 7);
    assert.equal(roles.size, 0);
    await press(reject.custom_id);
    await press(oldAccept.custom_id);
    assert.equal(roles.size, 0);
    const fresh = await press(`bandos:v:${hero}:${villain}`);
    await press(fresh.components[0].toJSON().components[0].custom_id);
    assert.deepEqual([...roles], [villain]);
    const blocked = await press(`bandos:h:${hero}:${villain}`);
    assert.match(blocked.content, /moderador/);
    assert.deepEqual([...roles], [villain]);
});
