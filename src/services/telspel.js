// Telspel: om de beurt verder tellen. Dubbel tellen of een fout getal = opnieuw vanaf 1.
import { getCountingGameConfig, getExpectedCountValue, isValidCountingMessage, recordCorrectCount, saveCountingGameConfig } from './countingGameService.js';
import { logger } from '../utils/logger.js';

const wachtrij = new Map(); // server-id -> laatste taak, zodat twee berichten tegelijk na elkaar tellen

async function verwerk(message, client) {
  const config = await getCountingGameConfig(client, message.guild.id);
  if (!config.enabled || !config.channelId || message.channel.id !== config.channelId) return false;

  let content = message.content.trim();
  if (config.system === 'decimal') {
    // "5 haha" telt als 5. Berichten zonder getal verpesten niets en worden alleen weggehaald.
    const getal = content.match(/^(\d+)(?=\s|$|[!.?])/)?.[1];
    if (!getal) {
      await message.delete().catch(() => {});
      return true;
    }
    content = getal;
  }

  const dubbel = message.author.id === config.lastUserId;
  if (!dubbel && isValidCountingMessage(content, config)) {
    const nieuw = await recordCorrectCount(client, message.guild.id, message.author.id);
    await message.react(nieuw.currentStreak % 100 === 0 ? '💯' : '✅').catch(() => {});
    return true;
  }

  const verwacht = getExpectedCountValue(config);
  const nogNiets = !config.currentStreak;
  await saveCountingGameConfig(client, message.guild.id, { ...config, nextNumber: 1, lastUserId: null, currentStreak: 0 });
  await message.react('❌').catch(() => {});
  const reden = dubbel ? 'Je mag niet twee keer achter elkaar tellen.' : `Het moest **${verwacht}** zijn.`;
  await message.reply({
    content: nogNiets
      ? `We beginnen bij **${verwacht}**.`
      : `💥 <@${message.author.id}> heeft het verpest bij **${verwacht}**! ${reden}\nBegin opnieuw bij **1**. Record: **${config.bestStreak}**.`,
    allowedMentions: { parse: [], repliedUser: false },
  });
  return true;
}

/** Geeft true terug als het bericht bij het telspel hoort. */
export function behandelTellen(message, client) {
  const sleutel = message.guild.id;
  const taak = (wachtrij.get(sleutel) ?? Promise.resolve())
    .then(() => verwerk(message, client))
    .catch((error) => {
      logger.error('Telspel mislukt:', error);
      return false;
    });
  wachtrij.set(sleutel, taak);
  taak.then(() => { if (wachtrij.get(sleutel) === taak) wachtrij.delete(sleutel); });
  return taak;
}
