import { ChannelType, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { alsCommando, start } from '../../services/giveaways.js';

export default {
    data: new SlashCommandBuilder()
        .setName("gcreate")
        .setDescription("Starts a new giveaway in a specified channel.")
        .addStringOption((option) =>
            option
                .setName("duration")
                .setDescription(
                    "Hoe lang, bijvoorbeeld 30m, 2u, 1d of 1w",
                )
                .setRequired(true),
        )
        .addIntegerOption((option) =>
            option
                .setName("winners")
                .setDescription("The number of winners to pick.")
                .setMinValue(1)
                .setMaxValue(10)
                .setRequired(true),
        )
        .addStringOption((option) =>
            option
                .setName("prize")
                .setDescription("De prijs. Eisen mogen erachter: invites:3, level:5 of booster:ja")
                .setRequired(true),
        )
        .addChannelOption((option) =>
            option
                .setName("channel")
                .setDescription("In welk kanaal? Leeg is het kanaal giveaways")
                .addChannelTypes(ChannelType.GuildText)
                .setRequired(false),
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

    execute: alsCommando(async (interaction, client) => {
        const { options, guild } = interaction;
        const { g, bericht } = await start(client, {
            guild, host: interaction.user.id, duur: options.getString('duration'), winnaars: options.getInteger('winners'), prijs: options.getString('prize'),
            kanaal: options.getChannel('channel'), hier: interaction.channel,
        });
        return `🎁 De giveaway voor **${g.prize}** staat in <#${g.channelId}>: ${bericht.url}`;
    }),
};
