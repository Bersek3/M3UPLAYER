import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export function usernameOf(input) {
    const name = input.trim().replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9_.]{1,24}$/.test(name) || name.endsWith('.')) {
        throw new Error('Escribe un usuario de TikTok como @nombre.');
    }
    return name;
}

export function openStore(file) {
    let entries = [];
    try {
        entries = JSON.parse(readFileSync(file, 'utf8'));
        if (!Array.isArray(entries)) throw new Error('El archivo de configuración debe contener una lista.');
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
    }
    function save(next) {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file + '.tmp', JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
        renameSync(file + '.tmp', file);
        entries = next;
    }
    return {
        list: () => [...entries],
        add(guild, user, channel) {
            const current = entries.find(entry => entry.guild === guild && entry.user === user);
            if (!current && entries.filter(entry => entry.guild === guild).length >= 20) {
                throw new Error('Este servidor ya tiene 20 streamers configurados.');
            }
            if (current?.channel === channel) return;
            save([...entries.filter(entry => entry !== current), { guild, user, channel, live: current?.live ?? null }]);
        },
        remove(guild, user) {
            const next = entries.filter(entry => entry.guild !== guild || entry.user !== user);
            if (next.length === entries.length) return false;
            save(next);
            return true;
        },
        has: entry => entries.includes(entry),
        mark(entry, live) {
            if (entries.includes(entry)) save(entries.map(item => item === entry ? { ...item, live } : item));
        }
    };
}

export async function checkLives(store, isLive, notify, onError) {
    const byUser = Map.groupBy(store.list(), entry => entry.user);
    for (const [user, entries] of byUser) {
        let live;
        try {
            live = await isLive(user);
            if (typeof live !== 'boolean') throw new Error('Respuesta de TikTok no válida.');
        } catch (error) {
            onError(user, error);
            continue;
        }
        for (const entry of entries) {
            if (!store.has(entry) || entry.live === live) continue;
            try {
                if (entry.live === false && live) await notify(entry);
                store.mark(entry, live);
            } catch (error) {
                onError(user, error);
            }
        }
    }
}
