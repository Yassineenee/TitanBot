import { PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { alsCommando, stop } from '../../services/giveaways.js';

export default {
    data: new SlashCommandBuilder()
        .setName("gend")
        .setDescription(
            "Ends an active giveaway immediately and picks the winner(s).",
        )
        .addStringOption((option) =>
            option
                .setName("messageid")
                .setDescription("The message ID of the giveaway to end.")
                .setRequired(true),
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

    execute: alsCommando(async (interaction, client) => {
        const id = interaction.options.getString('messageid')?.match(/\d{17,20}$/)?.[0] ?? '';
        const g = await stop(client, interaction.guild, id, interaction.user.id);
        return `🎁 Gestopt. De winnaars van **${g.prize}** staan in <#${g.channelId}>.`;
    }),
};
