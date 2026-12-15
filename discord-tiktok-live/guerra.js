import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { ChannelType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

const monthFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit' });
export function monthKey(date = new Date()) {
    const parts = monthFormat.formatToParts(date);
    return ['year', 'month'].map(type => parts.find(part => part.type === type).value).join('-');
}

export function levelFor(xp) {
    return Math.floor(Math.sqrt(xp / 25));
}

export function openWar(file) {
    let guilds = {};
    try { guilds = JSON.parse(readFileSync(file, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    let dirty = false;
    const save = () => {
        if (!dirty) return;
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file + '.tmp', JSON.stringify(guilds) + '\n', { mode: 0o600 });
        renameSync(file + '.tmp', file);
        dirty = false;
    };
    return {
        get: id => guilds[id],
        configure(id, roles) {
            const guild = guilds[id] ??= { xp: {}, months: {} };
            guild.roles = roles;
            dirty = true;
            save();
        },
        score(id, user, team, date) {
            const guild = guilds[id];
            if (!guild?.roles) return;
            const month = guild.months[monthKey(date)] ??= { heroes: 0, villains: 0 };
            month[team]++;
            guild.xp[user] = (guild.xp[user] ?? 0) + 1;
            dirty = true;
        },
        save
    };
}

export const warCommands = [
    new SlashCommandBuilder().setName('guerra').setDescription('Configura la guerra de bandos')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .addSubcommand(sub => sub.setName('configurar').setDescription('Activa el marcador y, opcionalmente, los chats de cada bando')
            .addRoleOption(o => o.setName('heroe').setDescription('Rol de Héroes').setRequired(true))
            .addRoleOption(o => o.setName('villano').setDescription('Rol de Villanos').setRequired(true))
            .addBooleanOption(o => o.setName('chats').setDescription('Crear o reutilizar ambos chats privados'))),
    new SlashCommandBuilder().setName('marcador').setDescription('Muestra los puntos y el resultado del mes anterior'),
    new SlashCommandBuilder().setName('nivel').setDescription('Muestra tu nivel y XP'),
    new SlashCommandBuilder().setName('top').setDescription('Muestra los 10 miembros con más XP')
];

export function scoreMessage(store, message) {
    if (!message.inGuild() || message.author.bot || message.webhookId || !message.member) return;
    const roles = store.get(message.guildId)?.roles;
    if (!roles) return;
    const hero = message.member.roles.cache.has(roles.hero);
    const villain = message.member.roles.cache.has(roles.villain);
    if (hero === villain) return;
    store.score(message.guildId, message.author.id, hero ? 'heroes' : 'villains', new Date(message.createdTimestamp));
}

async function privateChats(guild, roles) {
    const me = guild.members.me;
    if (!me?.permissions.has([PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles])) {
        throw new Error('LauBot necesita Gestionar canales y Gestionar roles para preparar los chats privados.');
    }
    const channels = await guild.channels.fetch();
    const result = [];
    for (const [name, allowed] of [['estrategias-heroes', roles.hero], ['estrategias-villanos', roles.villain]]) {
        const existing = channels.find(channel => channel?.name === name && channel.type === ChannelType.GuildText);
        const other = allowed === roles.hero ? roles.villain : roles.hero;
        const permissionOverwrites = [
            { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
            { id: other, deny: [PermissionFlagsBits.ViewChannel] },
            { id: allowed, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] },
            { id: me.id, allow: [PermissionFlagsBits.ViewChannel] }
        ];
        // Do not reconfigure an existing channel that happens to use the same name.
        if (existing && (existing.permissionOverwrites.cache.size !== 4 ||
            !existing.permissionOverwrites.cache.get(guild.id)?.deny.has(PermissionFlagsBits.ViewChannel) ||
            !existing.permissionOverwrites.cache.get(other)?.deny.has(PermissionFlagsBits.ViewChannel) ||
            !existing.permissionOverwrites.cache.get(allowed)?.allow.has(PermissionFlagsBits.ViewChannel) ||
            !existing.permissionOverwrites.cache.get(me.id)?.allow.has(PermissionFlagsBits.ViewChannel))) {
            throw new Error(`Ya existe #${name} con otros permisos. Revisa ese canal o configura la guerra con chats desactivados.`);
        }
        const channel = existing ?? await guild.channels.create({ name, type: ChannelType.GuildText, permissionOverwrites });
        result.push(`<#${channel.id}>`);
    }
    return result;
}

export async function handleWar(store, interaction) {
    if (!interaction.isChatInputCommand() || !warCommands.some(command => command.name === interaction.commandName)) return false;
    const { guild, commandName } = interaction;
    await interaction.deferReply(commandName === 'guerra' || commandName === 'nivel' ? { flags: MessageFlags.Ephemeral } : {});
    if (!guild) {
        await interaction.editReply('Usa este comando dentro del servidor.');
        return true;
    }
    if (commandName === 'guerra') {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
            await interaction.editReply('Necesitas el permiso Gestionar servidor.');
            return true;
        }
        const hero = interaction.options.getRole('heroe', true).id;
        const villain = interaction.options.getRole('villano', true).id;
        if (hero === villain || hero === guild.id || villain === guild.id) {
            await interaction.editReply('Elige dos roles distintos de @everyone.');
            return true;
        }
        const roles = { hero, villain };
        try {
            const chats = interaction.options.getBoolean('chats') ? await privateChats(guild, roles) : [];
            store.configure(guild.id, roles);
            await interaction.editReply('Guerra de bandos activada.' + (chats.length ? '\nChats privados ' + chats.join(' y ') : ''));
        } catch (error) {
            await interaction.editReply(error.code ? 'Discord no pudo preparar los canales privados.' : error.message);
        }
        return true;
    }
    const state = store.get(guild.id);
    if (!state?.roles) {
        await interaction.editReply('El administrador debe activar la guerra con `/guerra configurar`.');
        return true;
    }
    if (commandName === 'nivel') {
        const xp = state.xp[interaction.user.id] ?? 0;
        const level = levelFor(xp);
        await interaction.editReply(`⭐ **Nivel ${level}** · ${xp} XP\nTe faltan **${25 * (level + 1) ** 2 - xp} XP** para subir.`);
    } else if (commandName === 'top') {
        const ranking = Object.entries(state.xp).sort((a, b) => b[1] - a[1]).slice(0, 10);
        await interaction.editReply({
            content: ranking.length ? '**🏆 Top de niveles**\n' +
                ranking.map(([user, xp], i) => `${i + 1}. <@${user}> · Nivel ${levelFor(xp)} · ${xp} XP`).join('\n')
                : 'Todavía no hay XP registrada.',
            allowedMentions: { parse: [] }
        });
    } else {
        const month = monthKey();
        const [year, number] = month.split('-').map(Number);
        const previous = monthKey(new Date(Date.UTC(year, number - 2, 15)));
        const current = state.months[month] ?? { heroes: 0, villains: 0 };
        const last = state.months[previous];
        const winner = !last ? 'Sin puntos registrados' : last.heroes === last.villains ? 'Empate'
            : last.heroes > last.villains ? 'Héroes' : 'Villanos';
        await interaction.editReply(`⚔️ **Marcador · ${month}**\n🦸 Héroes: **${current.heroes}**\n🦹 Villanos: **${current.villains}**\n\n🏆 Mes anterior (${previous}): **${winner}**`);
    }
    return true;
}
