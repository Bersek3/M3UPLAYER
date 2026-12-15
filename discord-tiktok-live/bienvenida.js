import { ChannelType, EmbedBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

export const bienvenida = new SlashCommandBuilder()
    .setName('bienvenida')
    .setDescription('Publica la bienvenida de LMØ FAM')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption(option => option.setName('canal').setDescription('Canal donde publicar la bienvenida')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement));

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
        .setTitle('👋 ¡Bienvenid@ a la LMØ FAM! 💜')
        .setDescription('Así funciona todo por aquí.')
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

export async function handleBienvenida(interaction) {
    if (!interaction.isChatInputCommand() || interaction.commandName !== 'bienvenida') return false;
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
            PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks
        ])) {
        await interaction.editReply('Elige un canal visible donde LauBot pueda enviar mensajes e insertar enlaces.');
        return true;
    }
    await channel.send({ embeds: [welcomeEmbed(channels)], allowedMentions: { parse: [] } });
    await interaction.editReply(`Bienvenida publicada en <#${channel.id}>.`);
    return true;
}
