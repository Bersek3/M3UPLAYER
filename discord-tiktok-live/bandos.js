import {
    ActionRowBuilder, ButtonBuilder, ButtonStyle,
    MessageFlags, PermissionFlagsBits, SlashCommandBuilder
} from 'discord.js';
import { bannerCard } from './banner.js';
import { rulesEmbed } from './bienvenida.js';

export const bandos = new SlashCommandBuilder()
    .setName('bandos').setDescription('Publica el panel Héroe o Villano en este canal')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addRoleOption(option => option.setName('heroe').setDescription('Rol del bando Héroe').setRequired(true))
    .addRoleOption(option => option.setName('villano').setDescription('Rol del bando Villano').setRequired(true));

const privileged = [
    PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageRoles,
    PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageWebhooks, PermissionFlagsBits.ManageMessages,
    PermissionFlagsBits.BanMembers, PermissionFlagsBits.KickMembers, PermissionFlagsBits.ModerateMembers
];
const pending = new Set();
const confirmations = new Map();

function safeRole(role) {
    return role?.editable && role.id !== role.guild.id && !role.permissions.any(privileged, false);
}

export async function handleBandos(interaction) {
    const { guild } = interaction;
    const publishing = interaction.isChatInputCommand() && interaction.commandName === 'bandos';
    const choice = interaction.isButton() && /^bandos:(h|v):(\d{17,20}):(\d{17,20})$/.exec(interaction.customId);
    const decision = interaction.isButton() && /^bandos:(aceptar|rechazar):(\d{17,20})$/.exec(interaction.customId);
    if (!publishing && !choice && !decision) return false;

    if (decision) await interaction.deferUpdate();
    else await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
        if (!guild) throw new Error('Este panel solo funciona dentro de un servidor.');
        if (!guild.members.me?.permissions.has(PermissionFlagsBits.ManageRoles)) {
            throw new Error('LauBot necesita el permiso Gestionar roles.');
        }
        if (publishing) {
            if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageRoles)) {
                throw new Error('Necesitas el permiso Gestionar roles para publicar el panel.');
            }
            if (!interaction.appPermissions?.has([
                PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles
            ])) {
                throw new Error('LauBot necesita Enviar mensajes, Insertar enlaces y Adjuntar archivos para publicar el panel.');
            }
            const hero = guild.roles.cache.get(interaction.options.getRole('heroe', true).id);
            const villain = guild.roles.cache.get(interaction.options.getRole('villano', true).id);
            if (!safeRole(hero) || !safeRole(villain) || hero.id === villain.id) {
                throw new Error('Elige dos roles distintos sin permisos de moderación, ubicados debajo del rol de LauBot.');
            }
            const author = await guild.members.fetch(interaction.user.id);
            if (author.id !== guild.ownerId && [hero, villain].some(role =>
                author.roles.highest.comparePositionTo(role) <= 0)) {
                throw new Error('Los roles elegidos deben estar debajo de tu rol más alto.');
            }
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId(`bandos:h:${hero.id}:${villain.id}`)
                    .setLabel('Soy Héroe').setEmoji('🦸').setStyle(ButtonStyle.Primary),
                new ButtonBuilder().setCustomId(`bandos:v:${hero.id}:${villain.id}`)
                    .setLabel('Soy Villano').setEmoji('🦹').setStyle(ButtonStyle.Danger)
            );
            await interaction.channel.send(bannerCard(
                'bandos.png', 'Héroes contra Villanos',
                '**¿De qué lado estás? ⚔️**\n\nElige tu bando y acepta las reglas para entrar a la comunidad.\nDespués, solo un moderador puede cambiarte de bando.',
                row
            ));
            await interaction.editReply('Panel publicado en este canal.');
            return true;
        }

        if (interaction.message.author.id !== interaction.client.user.id) {
            throw new Error('Usa el panel publicado por LauBot.');
        }
        const key = `${guild.id}:${interaction.user.id}`;
        if (pending.has(key)) throw new Error('Tu elección anterior todavía se está guardando.');
        pending.add(key);
        try {
            const confirmation = confirmations.get(key);
            if (decision && confirmation?.id !== decision[2]) {
                await interaction.editReply({ content: 'Esta elección ya caducó. Vuelve al panel para empezar.', embeds: [], components: [] });
                return true;
            }
            if (decision?.[1] === 'rechazar') {
                confirmations.delete(key);
                await interaction.editReply({ content: 'Rechazaste las reglas. No se te asignó un bando.', embeds: [], components: [] });
                return true;
            }
            const [side, heroId, villainId] = decision ? confirmation.choice : choice.slice(1);
            const [hero, villain, member] = await Promise.all([
                guild.roles.fetch(heroId, { force: true }), guild.roles.fetch(villainId, { force: true }),
                guild.members.fetch({ user: interaction.user.id, force: true })
            ]);
            if (!safeRole(hero) || !safeRole(villain) || hero.id === villain.id) {
                throw new Error('Los roles de este panel ya no están disponibles para LauBot. Avisa a un administrador.');
            }
            if (member.roles.cache.has(hero.id) || member.roles.cache.has(villain.id)) {
                confirmations.delete(key);
                await interaction.editReply({ content: 'Ya tienes un bando. Habla con un moderador si quieres cambiarlo.', embeds: [], components: [] });
                return true;
            }
            const selected = side === 'h' ? hero : villain;
            if (!decision) {
                const id = interaction.id;
                confirmations.set(key, { id, choice: [side, heroId, villainId] });
                setTimeout(() => {
                    if (confirmations.get(key)?.id === id) confirmations.delete(key);
                }, 15 * 60 * 1000).unref();
                const row = new ActionRowBuilder().addComponents(
                    new ButtonBuilder().setCustomId(`bandos:aceptar:${id}`)
                        .setLabel('Aceptar').setEmoji('✅').setStyle(ButtonStyle.Success),
                    new ButtonBuilder().setCustomId(`bandos:rechazar:${id}`)
                        .setLabel('Rechazar').setEmoji('❌').setStyle(ButtonStyle.Danger)
                );
                await interaction.editReply({
                    content: `Elegiste **${selected.name}**. Lee las reglas antes de confirmar.`,
                    embeds: [rulesEmbed()], components: [row], allowedMentions: { parse: [] }
                });
                return true;
            }
            await member.roles.add(selected, 'Elección de bando y aceptación de reglas');
            confirmations.delete(key);
            await interaction.editReply({
                content: `Aceptaste las reglas. Tu bando es **${selected.name}**.`,
                embeds: [], components: [], allowedMentions: { parse: [] }
            });
        } finally {
            pending.delete(key);
        }
    } catch (error) {
        await interaction.editReply(error.code ? 'Discord no pudo completar la acción. Revisa los permisos de LauBot.' : error.message);
    }
    return true;
}
