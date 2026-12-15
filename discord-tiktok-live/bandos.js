import { fileURLToPath } from 'node:url';
import {
    ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder,
    MessageFlags, PermissionFlagsBits, SlashCommandBuilder
} from 'discord.js';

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
const bannerPath = fileURLToPath(new URL('./assets/bandos.png', import.meta.url));

function safeRole(role) {
    return role?.editable && role.id !== role.guild.id && !role.permissions.any(privileged, false);
}

export async function handleBandos(interaction) {
    const { guild } = interaction;
    const publishing = interaction.isChatInputCommand() && interaction.commandName === 'bandos';
    const choice = interaction.isButton() && /^bandos:(h|v):(\d{17,20}):(\d{17,20})$/.exec(interaction.customId);
    if (!publishing && !choice) return false;

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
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
            const embed = new EmbedBuilder().setColor(0x9555ba).setTitle('⚔️ Héroe o Villano')
                .setDescription('**¿De qué lado estás? ⚔️**\n\nElige tu bando para entrar a la comunidad.\nPuedes cambiarte cuando quieras tocando el otro botón.')
                .setImage('attachment://bandos.png');
            const banner = new AttachmentBuilder(bannerPath, { name: 'bandos.png', description: 'Héroes contra Villanos' });
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId(`bandos:h:${hero.id}:${villain.id}`)
                    .setLabel('Soy Héroe').setEmoji('🦸').setStyle(ButtonStyle.Primary),
                new ButtonBuilder().setCustomId(`bandos:v:${hero.id}:${villain.id}`)
                    .setLabel('Soy Villano').setEmoji('🦹').setStyle(ButtonStyle.Danger)
            );
            await interaction.channel.send({ embeds: [embed], components: [row], files: [banner] });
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
            const [, side, heroId, villainId] = choice;
            const [hero, villain, member] = await Promise.all([
                guild.roles.fetch(heroId, { force: true }), guild.roles.fetch(villainId, { force: true }),
                guild.members.fetch({ user: interaction.user.id, force: true })
            ]);
            if (!safeRole(hero) || !safeRole(villain) || hero.id === villain.id) {
                throw new Error('Los roles de este panel ya no están disponibles para LauBot. Avisa a un administrador.');
            }
            const [selected, other] = side === 'h' ? [hero, villain] : [villain, hero];
            const alreadyAssigned = member.roles.cache.has(selected.id);
            if (!alreadyAssigned) await member.roles.add(selected, 'Elección de bando');
            if (member.roles.cache.has(other.id)) {
                try {
                    await member.roles.remove(other, 'Cambio de bando');
                } catch (error) {
                    if (!alreadyAssigned) await member.roles.remove(selected, 'Reversión del cambio de bando').catch(() => {});
                    throw error;
                }
            }
            await interaction.editReply({ content: `Elegiste **${selected.name}**.`, allowedMentions: { parse: [] } });
        } finally {
            pending.delete(key);
        }
    } catch (error) {
        await interaction.editReply(error.code ? 'Discord no pudo completar la acción. Revisa los permisos de LauBot.' : error.message);
    }
    return true;
}
