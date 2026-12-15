import { fileURLToPath } from 'node:url';
import {
    ChannelType, Client, Events, GatewayIntentBits, MessageFlags,
    PermissionFlagsBits, SlashCommandBuilder
} from 'discord.js';
import { TikTokLiveConnection } from 'tiktok-live-connector';
import { checkLives, openStore, usernameOf } from './monitor.js';
import { bandos, handleBandos } from './bandos.js';
import { bienvenida, handleCommunityMessage, reglas } from './bienvenida.js';
import { handleWar, openWar, scoreMessage, warCommands } from './guerra.js';
import { handleSongs, openSongs, songCommands, songRanking } from './canciones.js';
import { startObsTop } from './obs-top.js';

const { DISCORD_TOKEN, DISCORD_GUILD_ID, POLL_SECONDS = '60' } = process.env;
const seconds = Number(POLL_SECONDS);
if (!DISCORD_TOKEN?.trim()) throw new Error('Configura DISCORD_TOKEN en .env.');
if (!Number.isInteger(seconds) || seconds < 30 || seconds > 86400) {
    throw new Error('POLL_SECONDS debe estar entre 30 y 86400.');
}
if (DISCORD_GUILD_ID && !/^\d{17,20}$/.test(DISCORD_GUILD_ID)) throw new Error('DISCORD_GUILD_ID no es válido.');

const store = openStore(fileURLToPath(new URL('./data/streamers.json', import.meta.url)));
const war = openWar(fileURLToPath(new URL('./data/guerra.json', import.meta.url)));
const songs = openSongs(fileURLToPath(new URL('./data/canciones.json', import.meta.url)));
if (DISCORD_GUILD_ID) {
    const overlay = startObsTop(songs, DISCORD_GUILD_ID);
    overlay.on('listening', () => console.log('Top 5 OBS: http://127.0.0.1:3039/obs/top-canciones'));
    overlay.on('error', error => console.warn('Fuente OBS no disponible:', error.code ?? error.name));
}
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages] });
client.on(Events.MessageCreate, message => scoreMessage(war, message));
const saveWar = () => {
    try { war.save(); } catch (error) { console.error('No se pudo guardar la guerra de bandos:', error.code ?? error.name); }
};
setInterval(saveWar, 5000).unref();
process.on('exit', saveWar);
const command = new SlashCommandBuilder()
    .setName('directos').setDescription('Configura avisos de directos en TikTok')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand(sub => sub.setName('agregar').setDescription('Añade un streamer o cambia su canal de avisos')
        .addStringOption(option => option.setName('usuario').setDescription('Nombre de TikTok').setRequired(true))
        .addChannelOption(option => option.setName('canal').setDescription('Canal de avisos')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true)))
    .addSubcommand(sub => sub.setName('quitar').setDescription('Quita un streamer')
        .addStringOption(option => option.setName('usuario').setDescription('Nombre de TikTok').setRequired(true)))
    .addSubcommand(sub => sub.setName('listar').setDescription('Lista los streamers configurados'));

client.on(Events.InteractionCreate, async interaction => {
    try {
        if (await handleBandos(interaction) || await handleCommunityMessage(interaction) ||
            await handleWar(war, interaction) || await handleSongs(songs, interaction)) return;
    } catch (error) {
        console.error('Error de comando de comunidad:', error.name, error.code ?? '');
        if (interaction.deferred) await interaction.editReply('No pude completar la acción en Discord.').catch(() => {});
        return;
    }
    if (!interaction.isChatInputCommand() || interaction.commandName !== 'directos') return;
    const guild = interaction.guild;
    try {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        if (!guild || !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
            await interaction.editReply('Necesitas el permiso Gestionar servidor.');
            return;
        }
        const action = interaction.options.getSubcommand();
        if (action === 'listar') {
            const entries = store.list().filter(entry => entry.guild === guild.id);
            await interaction.editReply(entries.map(entry => `@${entry.user} → <#${entry.channel}>`).join('\n') ||
                'Todavía no hay streamers configurados.');
            return;
        }
        const user = usernameOf(interaction.options.getString('usuario', true));
        if (action === 'quitar') {
            await interaction.editReply(store.remove(guild.id, user) ? `Quité a @${user}.` : `@${user} no estaba en la lista.`);
            return;
        }
        const selected = interaction.options.getChannel('canal', true);
        const channel = await guild.channels.fetch(selected.id);
        const permissions = channel?.permissionsFor(client.user);
        if (!permissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) {
            await interaction.editReply('El bot necesita Ver canal y Enviar mensajes en ese canal.');
            return;
        }
        store.add(guild.id, user, channel.id);
        await interaction.editReply(`Avisaré cuando @${user} empiece su próximo directo en <#${channel.id}>.`);
    } catch (error) {
        console.error('Error de comando:', error.name);
        if (interaction.deferred) await interaction.editReply(error.code ? 'No pude guardar la configuración.' : error.message)
            .catch(() => {});
    }
});

async function sendTikTokRanking(entry, ranking) {
    const { TIKTOK_CHAT_STREAMER, TIKTOK_CHAT_GUILD_ID, TIKTOK_SESSION_ID, TIKTOK_TARGET_IDC, SIGN_API_KEY } = process.env;
    if (entry.user !== TIKTOK_CHAT_STREAMER || entry.guild !== TIKTOK_CHAT_GUILD_ID ||
        !TIKTOK_SESSION_ID || !TIKTOK_TARGET_IDC || !SIGN_API_KEY) return;
    const connection = new TikTokLiveConnection(entry.user, {
        apiKey: SIGN_API_KEY,
        webClientOptions: { timeout: { request: 10000 }, retry: { limit: 0 } },
        session: { cookie: { type: 'cookie', value: { sessionId: TIKTOK_SESSION_ID, ttTargetIdc: TIKTOK_TARGET_IDC } } }
    });
    try {
        const room = await connection.fetchRoomId();
        for (const [index, song] of ranking.entries()) {
            if (index) await new Promise(resolve => setTimeout(resolve, 1500));
            await connection.sendMessage(`🎶 Top 5 · ${index + 1}. ${song.title}`, room);
        }
    } catch (error) {
        console.warn('No se pudo publicar el ranking en TikTok:', error.name);
    }
}

async function poll() {
    await checkLives(store,
        user => new TikTokLiveConnection(user, {
            webClientOptions: { timeout: { request: 10000 }, retry: { limit: 0 } }
        }).fetchIsLive(),
        async entry => {
            if (!client.guilds.cache.has(entry.guild)) return;
            const channel = await client.channels.fetch(entry.channel);
            if (!store.has(entry)) return;
            if (channel?.guildId !== entry.guild || !channel.isSendable()) throw new Error('Canal no disponible.');
            const content = `📣 **ESTAMOS EN DIRECTO POR TIKTOK !!**\nhttps://www.tiktok.com/@${entry.user}/live`;
            await channel.send({ content, allowedMentions: { parse: [] } });
            const ranking = songs.top(entry.guild);
            if (ranking.length) {
                await channel.send({ content: '🎶 **Top 5 de canciones del directo**\n' + songRanking(ranking),
                    allowedMentions: { parse: [] } }).catch(error => console.warn('No se pudo enviar el top 5:', error.name));
                await sendTikTokRanking(entry, ranking);
            }
        },
        (user, error) => console.warn(`No se pudo completar la comprobación de @${user} (${error.name}).`));
    setTimeout(poll, seconds * 1000);
}

client.once(Events.ClientReady, async () => {
    try {
        // Register commands individually to preserve unrelated commands.
        const commands = DISCORD_GUILD_ID
            ? (await client.guilds.fetch(DISCORD_GUILD_ID)).commands
            : client.application.commands;
        await commands.create(command.toJSON());
        await commands.create(bandos.toJSON());
        await commands.create(bienvenida.toJSON());
        await commands.create(reglas.toJSON());
        for (const warCommand of warCommands) await commands.create(warCommand.toJSON());
        for (const songCommand of songCommands) await commands.create(songCommand.toJSON());
        console.log('Bot conectado. Comandos de comunidad, directos, guerra y canciones registrados.');
        await poll();
    } catch (error) {
        console.error('No se pudo iniciar el bot:', error.name, error.code ?? '');
        client.destroy();
        process.exitCode = 1;
    }
});

await client.login(DISCORD_TOKEN.trim()).catch(error => {
    console.error('No se pudo iniciar sesión en Discord:', error.name, error.code ?? '');
    process.exitCode = 1;
});
