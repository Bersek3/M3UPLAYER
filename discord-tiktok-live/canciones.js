import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, escapeMarkdown, MessageFlags, PermissionFlagsBits, SlashCommandBuilder, StringSelectMenuBuilder } from 'discord.js';
import { searchYouTube, youtubeId, youtubeUrl, youtubeVideo } from './youtube.js';

const searches = new Map();

export const songCommands = [
    new SlashCommandBuilder().setName('pedir').setDescription('Recomienda una canción para el próximo directo')
        .addStringOption(o => o.setName('cancion').setDescription('Título y artista o enlace de YouTube').setRequired(true).setMaxLength(240)),
    new SlashCommandBuilder().setName('canciones').setDescription('Consulta o administra las canciones')
        .addSubcommand(sub => sub.setName('top').setDescription('Muestra las cinco canciones con más votos'))
        .addSubcommand(sub => sub.setName('quitar').setDescription('Retira tu canción y libera tu pedido para esta ronda'))
        .addSubcommand(sub => sub.setName('reiniciar').setDescription('Abre una nueva ronda de pedidos')
            .addBooleanOption(o => o.setName('confirmar').setDescription('Confirma que deseas borrar los pedidos y votos de esta ronda').setRequired(true)))
];

export function openSongs(file) {
    let rounds = {};
    try { rounds = JSON.parse(readFileSync(file, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const empty = () => ({ songs: [], votes: {} });
    function save(guild, round) {
        const next = { ...rounds, [guild]: round };
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file + '.tmp', JSON.stringify(next) + '\n', { mode: 0o600 });
        renameSync(file + '.tmp', file);
        rounds = next;
    }
    return {
        hasRequest: (guild, user) => rounds[guild]?.songs.some(song => song.user === user) ?? false,
        setMessage(guild, id, channel, message) {
            const round = rounds[guild];
            if (!round?.songs.some(song => song.id === id)) return;
            save(guild, { ...round, songs: round.songs.map(song => song.id === id
                ? { ...song, channel, message } : song) });
        },
        remove(guild, user) {
            const round = rounds[guild];
            const song = round?.songs.find(item => item.user === user);
            if (!song) return null;
            const votes = Object.fromEntries(Object.entries(round.votes).filter(([, id]) => id !== song.id));
            save(guild, { songs: round.songs.filter(item => item.id !== song.id), votes });
            return song;
        },
        add(guild, user, input, videoId) {
            const title = input.trim().replace(/\s+/gu, ' ');
            if (!title || title.length > 100) throw new Error('El título de la canción no es válido.');
            const round = rounds[guild] ?? empty();
            if (round.songs.some(song => song.user === user)) throw new Error('Ya recomendaste una canción en esta ronda.');
            if (round.songs.some(song => videoId && song.videoId ? song.videoId === videoId :
                song.title.toLowerCase() === title.toLowerCase())) {
                throw new Error('Esa canción ya está en la lista. Puedes votarla.');
            }
            const song = { id: randomUUID(), user, title, ...(videoId ? { videoId } : {}) };
            save(guild, { ...round, songs: [...round.songs, song] });
            return song;
        },
        vote(guild, user, songId) {
            const round = rounds[guild];
            const song = round?.songs.find(item => item.id === songId);
            if (!song) throw new Error('Esta canción fue retirada o pertenece a una ronda anterior.');
            if (round.votes[user] !== songId) save(guild, { ...round, votes: { ...round.votes, [user]: songId } });
            return song;
        },
        top(guild) {
            const round = rounds[guild] ?? empty();
            const counts = new Map();
            for (const id of Object.values(round.votes)) counts.set(id, (counts.get(id) ?? 0) + 1);
            return round.songs.map(song => ({ ...song, votes: counts.get(song.id) ?? 0 }))
                .sort((a, b) => b.votes - a.votes).slice(0, 5);
        },
        reset: guild => save(guild, empty())
    };
}

export function songRanking(songs) {
    return songs.map((song, index) => `${index + 1}. **${escapeMarkdown(song.title)}** · ${song.votes} voto${song.votes === 1 ? '' : 's'}${song.videoId ? ` · [YouTube](${youtubeUrl(song.videoId)})` : ''}`).join('\n');
}

function menuLabel(text) {
    return text.trim().replace(/\s+/gu, ' ').slice(0, 100);
}

export async function handleSongs(store, interaction) {
    const vote = interaction.isButton() && /^votar-cancion:([a-f\d-]{36})$/.exec(interaction.customId);
    const selection = interaction.isStringSelectMenu?.() && /^buscar-cancion:(\d{17,20})$/.exec(interaction.customId);
    const command = interaction.isChatInputCommand() && ['pedir', 'canciones'].includes(interaction.commandName);
    if (!vote && !selection && !command) return false;

    if (selection) await interaction.deferUpdate();
    else await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
        const guild = interaction.guildId;
        const user = interaction.user.id;
        if (!guild) throw new Error('Usa esta función dentro del servidor.');
        if (vote) {
            const song = store.vote(guild, user, vote[1]);
            await interaction.editReply({ content: `🗳️ Tu voto quedó en **${escapeMarkdown(song.title)}**. Puedes cambiarlo tocando otra canción.`,
                allowedMentions: { parse: [] } });
        } else if (selection || interaction.commandName === 'pedir') {
            if (!interaction.channel?.name?.toLowerCase().endsWith('pedidos-de-canciones')) {
                throw new Error('Usa /pedir en #pedidos-de-canciones.');
            }
            if (!interaction.appPermissions?.has(PermissionFlagsBits.SendMessages)) {
                throw new Error('LauBot necesita permiso para enviar mensajes en este canal.');
            }
            if (store.hasRequest(guild, user)) throw new Error('Ya recomendaste una canción en esta ronda.');
            const key = `${guild}:${user}`;
            let result;
            if (selection) {
                const query = searches.get(key);
                result = query?.id === selection[1] && query.results.find(video => video.id === interaction.values[0]);
                if (!result) throw new Error('La búsqueda expiró. Vuelve a usar /pedir.');
                searches.delete(key);
            } else {
                const input = interaction.options.getString('cancion', true).trim();
                const id = youtubeId(input);
                if (id) {
                    result = await youtubeVideo(id);
                } else {
                    if (!input || /^https?:\/\//i.test(input)) throw new Error('Pega un enlace válido a un video de YouTube o escribe título y artista.');
                    const apiKey = process.env.YOUTUBE_API_KEY?.trim();
                    if (!apiKey) throw new Error('La búsqueda por nombre aún no está configurada. Usa /pedir con un enlace de YouTube.');
                    const results = await searchYouTube(input, apiKey);
                    if (!results.length) throw new Error('No encontré resultados. Añade el artista o pega el enlace de YouTube.');
                    searches.set(key, { id: interaction.id, results });
                    setTimeout(() => {
                        if (searches.get(key)?.id === interaction.id) searches.delete(key);
                    }, 5 * 60 * 1000).unref();
                    const menu = new StringSelectMenuBuilder().setCustomId('buscar-cancion:' + interaction.id)
                        .setPlaceholder('Elige la versión correcta')
                        .addOptions(results.map(video => ({
                            label: menuLabel(video.title), value: video.id,
                            ...(video.channel?.trim() ? { description: menuLabel(video.channel) } : {})
                        })));
                    await interaction.editReply({
                        content: 'Elige el video que quieres recomendar.',
                        components: [new ActionRowBuilder().addComponents(menu)]
                    });
                    return true;
                }
            }
            const song = store.add(guild, user, menuLabel(result.title), result.id);
            const row = new ActionRowBuilder().addComponents(new ButtonBuilder()
                .setCustomId(`votar-cancion:${song.id}`).setLabel('Votar').setEmoji('🗳️').setStyle(ButtonStyle.Primary));
            const message = await interaction.channel.send({
                content: `🎤 **${escapeMarkdown(song.title)}**\n${youtubeUrl(result.id)}\nRecomendada por <@${user}>.`,
                components: [row], allowedMentions: { parse: [] }
            });
            store.setMessage(guild, song.id, message.channelId, message.id);
            await interaction.editReply({ content: 'Canción publicada.', components: [] });
        } else if (interaction.options.getSubcommand() === 'quitar') {
            searches.delete(`${guild}:${user}`);
            const song = store.remove(guild, user);
            if (!song) {
                await interaction.editReply('No tienes una canción en esta ronda.');
                return true;
            }
            if (song.channel && song.message) {
                try {
                    const channel = await interaction.client.channels.fetch(song.channel);
                    if (channel?.guildId === guild && channel.isTextBased()) {
                        const message = await channel.messages.fetch(song.message);
                        if (message.author.id === interaction.client.user.id) {
                            await message.edit({ content: '🎤 Esta recomendación fue retirada por su autor.', components: [],
                                allowedMentions: { parse: [] } });
                        }
                    }
                } catch (error) {
                    console.warn('No se pudo actualizar el mensaje de la canción retirada:', error.name);
                }
            }
            await interaction.editReply('Quité tu canción y sus votos. Ya puedes usar /pedir para recomendar otra.');
        } else if (interaction.options.getSubcommand() === 'reiniciar') {
            if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) throw new Error('Necesitas Gestionar servidor.');
            if (!interaction.options.getBoolean('confirmar', true)) throw new Error('Selecciona confirmar:True para reiniciar la ronda.');
            store.reset(guild);
            await interaction.editReply('Nueva ronda abierta. Ya se puede recomendar y votar de nuevo.');
        } else {
            const ranking = songRanking(store.top(guild));
            await interaction.editReply({ content: ranking ? '🎶 **Top 5 de canciones**\n' + ranking : 'Todavía no hay canciones.',
                allowedMentions: { parse: [] } });
        }
    } catch (error) {
        await interaction.editReply(error.code ? 'No pude completar el pedido en Discord.' : error.message);
    }
    return true;
}
