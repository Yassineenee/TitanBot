import { SlashCommandBuilder, PermissionFlagsBits, PermissionsBitField, ChannelType, MessageFlags } from 'discord.js';
import { createEmbed, successEmbed } from '../../utils/embeds.js';
import { logEvent } from '../../utils/moderation.js';
import { logger } from '../../utils/logger.js';
import { getColor } from '../../config/bot.js';

import { InteractionHelper } from '../../utils/interactionHelper.js';
import { replyUserError, ErrorTypes } from '../../utils/errorHandler.js';
const MAX_LEEFTIJD = 14 * 24 * 60 * 60_000 - 60_000; // ouder kan Discord niet in één keer verwijderen
const MAX_PAGINAS = 10; // zoek hooguit 1000 berichten terug

/** De laatste berichten van één persoon in dit kanaal. */
async function zoekVan(channel, userId, aantal) {
  const gevonden = [];
  let before;
  for (let i = 0; i < MAX_PAGINAS && gevonden.length < aantal; i++) {
    const pagina = await channel.messages.fetch({ limit: 100, cache: false, ...(before && { before }) });
    const recent = [...pagina.values()].filter((m) => Date.now() - m.createdTimestamp < MAX_LEEFTIJD);
    gevonden.push(...recent.filter((m) => m.author.id === userId));
    if (pagina.size < 100 || recent.length < pagina.size) break;
    before = pagina.lastKey();
  }
  return gevonden.slice(0, aantal);
}

export default {
    data: new SlashCommandBuilder()
    .setName("purge")
    .setDescription("Delete a specific amount of messages")
    .addIntegerOption((option) =>
      option
        .setName("amount")
        .setDescription("Number of messages (1-100)")
        .setRequired(true),
    )
    .addUserOption((option) =>
      option
        .setName("user")
        .setDescription("Alleen berichten van dit lid"),
    )
.setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
  category: "moderation",
  abuseProtection: { maxAttempts: 5, windowMs: 60_000 },

  async execute(interaction, config, client) {
    const deferSuccess = await InteractionHelper.safeDefer(interaction, {
      flags: MessageFlags.Ephemeral,
    });
    if (!deferSuccess) {
      logger.warn(`Purge interaction defer failed`, {
        userId: interaction.user.id,
        guildId: interaction.guildId,
        commandName: 'purge'
      });
      return;
    }

    const amount = interaction.options.getInteger("amount");
    const channel = interaction.channel;

    if (amount < 1 || amount > 100)
      return await replyUserError(interaction, { type: ErrorTypes.VALIDATION, message: 'Please specify a number between 1 and 100.' });

    try {
      const user = interaction.options.getUser("user");
      const fetched = user ? await zoekVan(channel, user.id, amount) : await channel.messages.fetch({ limit: amount });
      const deletedCount = user && !fetched.length ? 0 : (await channel.bulkDelete(fetched, true)).size;
      if (user && !deletedCount) {
        return await replyUserError(interaction, { type: ErrorTypes.VALIDATION, message: `Ik vind hier geen berichten van <@${user.id}> van de laatste 14 dagen.` });
      }

      await logEvent({
        client,
        guild: interaction.guild,
        event: {
          action: "Messages Purged",
          target: `${channel} (${deletedCount} messages)`,
          executor: `${interaction.user.tag} (${interaction.user.id})`,
          reason: user ? `${deletedCount} berichten van <@${user.id}> verwijderd` : `Deleted ${deletedCount} messages`,
          metadata: {
            channelId: channel.id,
            messageCount: deletedCount,
            requestedAmount: amount,
            moderatorId: interaction.user.id
          }
        }
      });

      await InteractionHelper.safeEditReply(interaction, {
        embeds: [
          successEmbed(
            "Messages Purged",
            user ? `${deletedCount} ${deletedCount === 1 ? 'bericht' : 'berichten'} van <@${user.id}> verwijderd in ${channel}.` : `Deleted ${deletedCount} messages in ${channel}.`,
          ),
        ],
        flags: MessageFlags.Ephemeral,
      });

      setTimeout(() => {
        interaction.deleteReply().catch(err => 
          logger.debug('Failed to auto-delete purge response:', err)
        );
      }, 3000);
    } catch (error) {
      logger.error('Purge command error:', error);
      await replyUserError(interaction, { type: ErrorTypes.UNKNOWN, message: 'An unexpected error occurred during message deletion. Note: Messages older than 14 days cannot be bulk deleted.' });
    }
  }
};