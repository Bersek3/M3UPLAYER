import { fileURLToPath } from 'node:url';
import {
    AttachmentBuilder, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder,
    MessageFlags, TextDisplayBuilder
} from 'discord.js';

export function bannerCard(filename, description, text, buttons) {
    const file = new AttachmentBuilder(fileURLToPath(new URL('./assets/' + filename, import.meta.url)), {
        name: filename, description
    });
    const gallery = new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL('attachment://' + filename).setDescription(description)
    );
    const card = new ContainerBuilder().setAccentColor(0x9555ba)
        .addMediaGalleryComponents(gallery)
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
    if (buttons) card.addActionRowComponents(buttons);
    return {
        flags: MessageFlags.IsComponentsV2,
        components: [card],
        files: [file],
        allowedMentions: { parse: [] }
    };
}
