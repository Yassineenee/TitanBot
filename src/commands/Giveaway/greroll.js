import { PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { alsCommando, opnieuw } from '../../services/giveaways.js';

export default {
    data: new SlashCommandBuilder()
        .setName("greroll")
        .setDescription("Rerolls the winner(s) for an ended giveaway.")
        .addStringOption((option) =>
            option
                .setName("messageid")
                .setDescription("The message ID of the ended giveaway.")
                .setRequired(true),
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

    execute: alsCommando(async (interaction, client) => {
        const id = interaction.options.getString('messageid')?.match(/\d{17,20}$/)?.[0] ?? '';
        const g = await opnieuw(client, interaction.guild, id, interaction.user.id);
        return `🎁 Opnieuw geloot. De nieuwe winnaars van **${g.prize}** staan in <#${g.channelId}>.`;
    }),
};
