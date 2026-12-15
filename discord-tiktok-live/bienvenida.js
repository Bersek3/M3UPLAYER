import { fileURLToPath } from 'node:url';
import { AttachmentBuilder, ChannelType, EmbedBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

export function withBanner(name, embed) {
    const filename = name + '.jpeg';
    const file = new AttachmentBuilder(fileURLToPath(new URL('./assets/' + filename, import.meta.url)), {
        name: filename, description: name === 'bienvenido' ? 'Bienvenid@ a la LMØ FAM' : name
    });
    return {
        embeds: [new EmbedBuilder().setColor(0x9555ba).setImage('attachment://' + filename), embed],
        files: [file]
    };
}

export const bienvenida = new SlashCommandBuilder()
    .setName('bienvenida')
    .setDescription('Publica la bienvenida de LMØ FAM')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption(option => option.setName('canal').setDescription('Canal donde publicar la bienvenida')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement));

export const reglas = new SlashCommandBuilder()
    .setName('reglas')
    .setDescription('Publica las reglas de la comunidad de LauGamer')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption(option => option.setName('canal').setDescription('Canal donde publicar las reglas')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement));

export function rulesEmbed() {
    return new EmbedBuilder()
        .setColor(0x9555ba)
        .setTitle('📜 Reglas de la comunidad de LauGamer')
        .addFields(
            { name: '1. 💜 Buena vibra siempre', value: 'Aquí venimos a pasarla bien, cero toxicidad.' },
            { name: '2. 🚫 Nada de insultos, acoso ni discriminación', value: 'Ni en broma.' },
            { name: '3. 🙅 No spam ni autopromo', value: 'Solo con permiso de los mods.' },
            { name: '4. 🔞 Contenido permitido', value: 'Nada de contenido +18, gore o violento.' },
            { name: '5. 🎤 Respeta los gustos musicales de todos', value: 'Todas las canciones son válidas.' },
            { name: '6. 🛡️ Haz caso a los mods', value: 'Si algo te molesta, avísale a un mod en privado.' },
            { name: '7. 🤖 Moderación automática', value: 'El bot modera solo: 1ra falta = aviso, después vienen silencios temporales.' }
        )
        .setFooter({ text: 'Al quedarte en el servidor aceptas estas reglas 💜' });
}

function channelReference(channels, name, label) {
    const matches = channels.filter(channel => channel?.name === name || channel?.name.endsWith('・' + name));
    return matches.size === 1 ? `<#${matches.first().id}>` : `**${label}**`;
}

export function welcomeEmbed(channels) {
    const bandos = channelReference(channels, 'elige-tu-bando', '⚔️・elige-tu-bando');
    const anuncios = channelReference(channels, 'anuncios', '📢・anuncios');
    const canciones = channelReference(channels, 'pedidos-de-canciones', '🎤・pedidos-de-canciones');
    const general = channelReference(channels, 'chat-general', '💬・chat-general');
    const clips = channelReference(channels, 'clips-y-memes', '🎬・clips-y-memes');
    const voz = channelReference(channels, 'Live y karaoke', '🎤 Live y karaoke');

    return new EmbedBuilder()
        .setColor(0x9555ba)
        .addFields(
            { name: '1️⃣ Elige tu bando y acepta las reglas', value:
                `Entra a ${bandos} y toca 🦸 **Héroe** o 🦹 **Villano**. Cuando salgan las reglas, toca ✅ para aceptarlas y abrir el servidor. Si tocas ❌, no puedes entrar.\n\n🦹 Los villanos quieren que me quede en live hasta tarde.\n🦸 Los héroes me rescatan para que pueda irme a dormir 😴` },
            { name: '2️⃣ Anuncios 📢', value:
                `En ${anuncios} aviso cuando prendo live en TikTok y dejo el mensajito del día, el marcador de la guerra y los sorteos. Para recibir el aviso del live, toca 🔔 en el mensaje de las reglas.\n\n**Horario**\nLunes a viernes · 9 a. m. y 9 p. m.\nSábado · 9 a. m.\nDomingo · 9 p. m.\nEscribe \`/horario\` para verlo.` },
            { name: '3️⃣ Pedidos de canciones 🎤', value:
                `En ${canciones}, cada quien recomienda **una canción** con \`/pedir\` y vota por su favorita con 🗳️. Tienes un voto y puedes cambiarlo. El top 5 sale en el chat cuando prendo live.` },
            { name: '4️⃣ Sorteos 🎉', value:
                `Cuando haya un sorteo, aparecerá en ${anuncios}. Toca 🎉 **Participar** y listo. Algunos piden un nivel mínimo, así que mientras más actives, más chance tienes.` },
            { name: '5️⃣ Niveles ⭐', value:
                'Cada vez que hablas ganas XP. Usa `/nivel` para ver tu nivel y `/top` para ver a los más activos. En los niveles **5, 10 y 20** hay roles especiales 👑.' },
            { name: '6️⃣ Guerra de bandos ⚔️', value:
                'Cada mensaje que escribes suma puntos para tu bando. Cada bando tiene un chat secreto para armar estrategias. Usa `/marcador` para ver quién va ganando. Cada mes gana un bando 🏆.' },
            { name: '7️⃣ Para hablar 💬', value:
                `Preséntate y comenta el live en ${general}. Comparte clips, fanart y memes en ${clips}. Para conversar por voz, entra a ${voz}.` },
            { name: '💡 ¿Cómo se usa un comando?', value:
                'Escribe `/` en la caja de mensajes, elige el comando, llena lo que te pide y pulsa Enter.' },
            { name: '🛡️ Buena vibra siempre', value:
                'Nada de insultos, spam ni toxicidad. El bot borra esos mensajes y avisa. Cuidemos este espacio entre todos 💜' }
        );
}

export async function handleCommunityMessage(interaction) {
    if (!interaction.isChatInputCommand() || !['bienvenida', 'reglas'].includes(interaction.commandName)) return false;
    const publishingRules = interaction.commandName === 'reglas';
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const { guild } = interaction;
    if (!guild || !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
        await interaction.editReply('Necesitas el permiso Gestionar servidor.');
        return true;
    }
    const channels = await guild.channels.fetch();
    const selected = interaction.options.getChannel('canal')?.id ?? interaction.channelId;
    const channel = channels.get(selected);
    if (!channel?.isSendable() || !channel.permissionsFor(interaction.member)?.has(PermissionFlagsBits.ViewChannel) ||
        !channel.permissionsFor(interaction.client.user)?.has([
            PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks,
            PermissionFlagsBits.AttachFiles
        ])) {
        await interaction.editReply('Elige un canal visible donde LauBot pueda enviar mensajes, insertar enlaces y adjuntar archivos.');
        return true;
    }
    const embed = publishingRules ? rulesEmbed() : welcomeEmbed(channels);
    await channel.send({ ...withBanner(publishingRules ? 'reglas' : 'bienvenido', embed), allowedMentions: { parse: [] } });
    await interaction.editReply(`${publishingRules ? 'Reglas publicadas' : 'Bienvenida publicada'} en <#${channel.id}>.`);
    return true;
}
