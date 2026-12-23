// Giveaways: starten, meedoen met een knop, eisen (uitnodigingen, level, boosten), eerlijk loten en opnieuw loten.
import { randomInt } from 'node:crypto';
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, PermissionFlagsBits as P, SeparatorBuilder, TextDisplayBuilder,
} from 'discord.js';
import { getGuildGiveaways, saveGiveaway } from '../utils/giveaways.js';
import { getUserLevelData } from './leveling/leveling.js';
import { EVENT_TYPES, logEvent } from './loggingService.js';
import { aantalGeldig } from './uitnodigingen.js';
import { staffNiveau } from './staff.js';
import { Mutex } from '../utils/mutex.js';
import { logger } from '../utils/logger.js';

const GROEN = 0x43d17a;
const GRIJS = 0x6b7280;
const MIN = 60_000;
const MAX = 30 * 86_400_000;
const MAX_WINNAARS = 10;
const EENHEID = { m: 60_000, u: 3_600_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };

/** Fouten die je zo aan de gebruiker kunt laten zien. */
export class Melding extends Error {}

export function leesDuur(invoer) {
  const m = String(invoer ?? '').trim().match(/^(\d{1,4})\s*(m|u|h|d|w)[a-z]*$/i);
  const ms = m ? Number(m[1]) * EENHEID[m[2].toLowerCase()] : 0;
  if (!m) throw new Melding('Die tijd begrijp ik niet. Gebruik bijvoorbeeld `30m`, `2u`, `1d` of `1w`.');
  if (ms < MIN || ms > MAX) throw new Melding('Een giveaway duurt minstens 1 minuut en hoogstens 30 dagen.');
  return ms;
}

/** "Discord Nitro invites:3 level:5 booster:ja" -> prijs en eisen. Alleen wat helemaal achteraan staat, telt als eis. */
export function leesPrijs(tekst) {
  let prijs = String(tekst ?? '').trim();
  const eisen = {};
  for (;;) {
    const getal = prijs.match(/(?:^|\s)(invites?|uitnodigingen|level)[:=](\d{1,4})$/i);
    const boost = prijs.match(/(?:^|\s)boosters?[:=]ja$/i);
    if (getal) eisen[getal[1].toLowerCase() === 'level' ? 'level' : 'invites'] = Number(getal[2]);
    else if (boost) eisen.booster = true;
    else break;
    prijs = prijs.slice(0, (getal ?? boost).index).trim();
  }
  if (!prijs) throw new Melding('Wat is de prijs? Bijvoorbeeld `,gcreate 1d 1 Discord Nitro`.');
  if (prijs.length > 200) throw new Melding('De prijs mag hoogstens 200 tekens zijn.');
  return { prijs, eisen };
}

const eisRegels = (eisen = {}) => [
  eisen.invites && `📨 Minstens **${eisen.invites}** ${eisen.invites === 1 ? 'uitnodiging' : 'uitnodigingen'} die ${eisen.invites === 1 ? 'meetelt' : 'meetellen'}`,
  eisen.level && `⭐ Minstens level **${eisen.level}**`,
  eisen.booster && '🚀 Je boost de server',
].filter(Boolean);

/** Wat iemand nog mist om mee te mogen doen. Leeg = alles in orde. */
async function mist(client, member, eisen = {}) {
  const uit = [];
  if (eisen.booster && !member.premiumSince) uit.push('🚀 Je boost de server nog niet.');
  if (eisen.level) {
    const { level = 0 } = await getUserLevelData(client, member.guild.id, member.id) ?? {};
    if (level < eisen.level) uit.push(`⭐ Je bent level **${level}**, je hebt level **${eisen.level}** nodig.`);
  }
  if (eisen.invites) {
    const aantal = await aantalGeldig(client, member.guild, member.id);
    if (aantal < eisen.invites) uit.push(`📨 Je hebt **${aantal}** ${aantal === 1 ? 'uitnodiging' : 'uitnodigingen'}, je hebt er **${eisen.invites}** nodig. Alleen leden die er nog zijn, die geverifieerd zijn en een account van minstens een week oud hebben, tellen mee.`);
  }
  return uit;
}

const noem = (ids) => ids.map((id) => `<@${id}>`).join(', ');
const knop = (id, label, emoji, stijl = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setEmoji(emoji).setStyle(stijl);
const tekst = (content) => new TextDisplayBuilder().setContent(content);
const isKlaar = (g) => Boolean(g.ended || g.isEnded);

export function paneel(g, pingRol = null) {
  const aantal = g.participants?.length ?? 0;
  const eind = Math.floor(Number(g.endsAt ?? g.endTime) / 1000);
  const klaar = isKlaar(g);
  const doos = new ContainerBuilder().setAccentColor(klaar ? GRIJS : GROEN).addTextDisplayComponents(tekst(`## 🎁 ${g.prize}`));
  if (klaar) {
    const winnaars = g.winnerIds ?? [];
    doos.addTextDisplayComponents(tekst(`${winnaars.length ? `🏆 **Gewonnen door:** ${noem(winnaars)}` : '😔 Er was geen geldige deelnemer.'}\nAfgelopen op <t:${Math.floor((Date.parse(g.endedAt) || Date.now()) / 1000)}:f>`));
  } else {
    doos.addTextDisplayComponents(tekst(`⏰ Eindigt <t:${eind}:R> (<t:${eind}:f>)\n🏆 **${g.winnerCount}** ${g.winnerCount === 1 ? 'winnaar' : 'winnaars'}`));
    const eisen = eisRegels(g.eisen);
    if (eisen.length) doos.addSeparatorComponents(new SeparatorBuilder()).addTextDisplayComponents(tekst(`**Om mee te doen**\n${eisen.join('\n')}`));
  }
  doos.addSeparatorComponents(new SeparatorBuilder()).addActionRowComponents(new ActionRowBuilder().addComponents(klaar
    ? [knop('gopnieuw', 'Opnieuw loten', '🎲'), knop('gwie', `Deelnemers (${aantal})`, '👥')]
    : [knop('gmee', `Meedoen (${aantal})`, '🎉', ButtonStyle.Success), knop('gwie', 'Deelnemers', '👥'), knop('gstop', 'Stoppen', '⏹️')]));
  doos.addTextDisplayComponents(tekst(`-# Van <@${g.hostId}>${pingRol ? ` · <@&${pingRol}>` : ''}`));
  return { flags: MessageFlags.IsComponentsV2, components: [doos] };
}

const slot = (guildId, taak) => Mutex.runExclusive(`giveaways:${guildId}`, taak);
async function zoek(client, guildId, id) {
  const g = (await getGuildGiveaways(client, guildId)).find((x) => x.messageId === id);
  if (!g) throw new Melding('Deze giveaway bestaat niet meer.');
  return g;
}
/** Losse leesbeurt, die wacht tot er niets meer wordt opgeslagen. */
const lees = (client, guildId, id) => slot(guildId, () => zoek(client, guildId, id));
const bewaar = async (client, guildId, g) => { if (!await saveGiveaway(client, guildId, g)) throw new Error('giveaway opslaan mislukt'); };
const pingRolVan = async (client, guild) => {
  const id = (await client.db.get(`guild:${guild.id}:rollenmenu`, {}))?.Giveaways;
  return guild.roles.cache.has(id) ? id : null;
};
async function herteken(client, guild, g) {
  const channel = guild.channels.cache.get(g.channelId);
  const bericht = await channel?.messages.fetch(g.messageId).catch(() => null);
  if (!bericht) return null;
  // Giveaways van voor dit systeem hadden een embed; die moet dan leeg.
  const oud = bericht.embeds?.length || bericht.content ? { content: null, embeds: [] } : {};
  await bericht.edit({ ...oud, ...paneel(g, await pingRolVan(client, guild)), allowedMentions: { parse: [] } });
  return bericht;
}
const log = (client, guild, eventType, description, g, userId) => logEvent({
  client, guildId: guild.id, eventType,
  data: { title: description, userId, channelId: g.channelId, lines: [`**Prijs:** ${g.prize}`, `**Kanaal:** <#${g.channelId}>`, ...(userId ? [`**Door:** <@${userId}>`] : []), ...(g.winnerIds ? [`**Winnaars:** ${noem(g.winnerIds) || 'geen'}`, `**Deelnemers:** ${g.participants.length}`] : [])] },
}).catch((error) => logger.debug(`Giveaway loggen mislukt: ${error.message}`));

export const magGiveaways = async (client, member) => member.permissions.has(P.ManageGuild) || await staffNiveau(client, member) >= 4;

/** Zonder kanaal komt hij in het vaste kanaal giveaways. */
export async function start(client, { guild, host, duur, winnaars, prijs, kanaal, hier }) {
  const ms = leesDuur(duur);
  if (!Number.isInteger(winnaars) || winnaars < 1 || winnaars > MAX_WINNAARS) throw new Melding(`Kies 1 tot ${MAX_WINNAARS} winnaars.`);
  const { prijs: prize, eisen } = leesPrijs(prijs);
  const vast = (await client.db.get(`guild:${guild.id}:stand`, null))?.kanalen?.giveaways?.id;
  const channel = kanaal ?? guild.channels.cache.get(vast) ?? hier;
  if (!channel?.isTextBased() || !channel.permissionsFor(guild.members.me)?.has([P.ViewChannel, P.SendMessages])) throw new Melding('In dat kanaal kan ik geen berichten plaatsen.');
  const eind = Date.now() + ms;
  const g = {
    channelId: channel.id, guildId: guild.id, prize, hostId: host, endTime: eind, endsAt: eind, winnerCount: winnaars, eisen,
    participants: [], isEnded: false, ended: false, createdAt: new Date().toISOString(),
  };
  const ping = await pingRolVan(client, guild);
  const bericht = await channel.send({ ...paneel(g, ping), allowedMentions: { parse: [], roles: ping ? [ping] : [] } });
  g.messageId = bericht.id;
  try {
    await slot(guild.id, () => bewaar(client, guild.id, g));
  } catch (error) {
    await bericht.delete().catch(() => {}); // anders staat er een giveaway die nooit afloopt
    throw error;
  }
  await log(client, guild, EVENT_TYPES.GIVEAWAY_CREATE, 'Giveaway gestart', g, host);
  return { g, bericht };
}

/** Alleen wie er nog is en nog steeds aan de eisen voldoet, kan winnen. */
async function loot(client, guild, g, zonder = []) {
  const over = [...new Set(g.participants ?? [])].filter((id) => !zonder.includes(id));
  const winnaars = [];
  while (over.length && winnaars.length < g.winnerCount) {
    const [id] = over.splice(randomInt(over.length), 1);
    const member = await guild.members.fetch(id).catch(() => null);
    if (member && !member.user.bot && !(await mist(client, member, g.eisen)).length) winnaars.push(id);
  }
  return winnaars;
}

async function maakBekend(guild, g, bericht, opnieuw) {
  const channel = guild.channels.cache.get(g.channelId);
  if (!channel) return;
  const w = g.winnerIds;
  const content = w.length
    ? `${opnieuw ? '🎲 Er is opnieuw geloot.' : '🎉'} Gefeliciteerd ${noem(w)}! ${w.length === 1 ? 'Je hebt' : 'Jullie hebben'} **${g.prize}** gewonnen. Stuur <@${g.hostId}> een bericht om je prijs te krijgen.`
    : `😔 De giveaway voor **${g.prize}** is afgelopen, maar er was geen geldige deelnemer.`;
  await channel.send({ content, allowedMentions: { parse: [], users: w }, ...(bericht && { reply: { messageReference: bericht.id, failIfNotExists: false } }) });
}

/** Eerst opslaan en dan pas melden, zodat een giveaway nooit twee keer winnaars krijgt. */
export async function stop(client, guild, id, door = null) {
  const g = await slot(guild.id, async () => {
    const nu = await zoek(client, guild.id, id);
    if (isKlaar(nu)) throw new Melding('Deze giveaway is al afgelopen.');
    Object.assign(nu, { winnerIds: await loot(client, guild, nu), ended: true, isEnded: true, endedAt: new Date().toISOString(), endedBy: door });
    await bewaar(client, guild.id, nu);
    return nu;
  });
  const bericht = await herteken(client, guild, g).catch((error) => { logger.warn(`Giveaway bijwerken mislukt: ${error.message}`); return null; });
  await maakBekend(guild, g, bericht, false).catch((error) => logger.warn(`Winnaars melden mislukt: ${error.message}`));
  await log(client, guild, EVENT_TYPES.GIVEAWAY_WINNER, 'Giveaway afgelopen', g, door);
  return g;
}

export async function opnieuw(client, guild, id, door) {
  const g = await slot(guild.id, async () => {
    const nu = await zoek(client, guild.id, id);
    if (!isKlaar(nu)) throw new Melding('Deze giveaway loopt nog. Stop hem eerst.');
    const eerder = [...new Set([...(nu.eerdereWinnaars ?? []), ...(nu.winnerIds ?? [])])];
    const winnaars = await loot(client, guild, nu, eerder);
    if (!winnaars.length) throw new Melding('Er is niemand anders meer die kan winnen.');
    Object.assign(nu, { winnerIds: winnaars, eerdereWinnaars: eerder, rerolledAt: new Date().toISOString(), rerolledBy: door });
    await bewaar(client, guild.id, nu);
    return nu;
  });
  const bericht = await herteken(client, guild, g).catch(() => null);
  await maakBekend(guild, g, bericht, true).catch((error) => logger.warn(`Winnaars melden mislukt: ${error.message}`));
  await log(client, guild, EVENT_TYPES.GIVEAWAY_REROLL, 'Giveaway opnieuw geloot', g, door);
  return g;
}

/** Elke minuut: wat voorbij is, afronden. */
let bezig = false;
export async function controleerGiveaways(client) {
  if (bezig || !client.db) return;
  bezig = true;
  try {
    for (const guild of client.guilds.cache.values()) {
      for (const g of await slot(guild.id, () => getGuildGiveaways(client, guild.id))) {
        if (isKlaar(g) || Number(g.endsAt ?? g.endTime) > Date.now()) continue;
        await stop(client, guild, g.messageId).catch((error) => logger.error(`Giveaway ${g.messageId} afronden mislukt:`, error));
      }
    }
  } finally {
    bezig = false;
  }
}

// ---- Knoppen ----

const prive = (content, components = []) => ({ content, components, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

/** Vangt fouten af en antwoordt altijd alleen aan wie klikte. */
const veilig = (actie) => async (interaction, client, args = []) => {
  try {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const { flags, ...antwoord } = await actie(interaction, client, args);
    await interaction.editReply(antwoord);
  } catch (error) {
    if (!(error instanceof Melding)) logger.error('Giveawayknop mislukt:', error);
    await interaction.editReply({ content: error instanceof Melding ? error.message : 'Dat is niet gelukt. Probeer het zo nog eens.', components: [] }).catch(() => {});
  }
};
const alleenTeam = async (interaction, client) => {
  if (!await magGiveaways(client, interaction.member)) throw new Melding('🔒 Alleen het team kan dit.');
};
const rij = (...knoppen) => [new ActionRowBuilder().addComponents(knoppen)];

const meedoen = veilig(async (interaction, client) => {
  const { guild, member, message } = interaction;
  const eerst = await lees(client, guild.id, message.id);
  if (isKlaar(eerst) || Number(eerst.endsAt ?? eerst.endTime) <= Date.now()) throw new Melding('Deze giveaway is afgelopen.');
  if (eerst.participants?.includes(member.id)) return prive('Je doet al mee! 🎉 Wil je er toch uit?', rij(knop(`guit:${message.id}`, 'Niet meer meedoen', '🚪')));
  const ontbreekt = await mist(client, member, eerst.eisen);
  if (ontbreekt.length) return prive(`Je kunt nog niet meedoen:\n${ontbreekt.join('\n')}`);
  const g = await slot(guild.id, async () => {
    const nu = await zoek(client, guild.id, message.id);
    if (isKlaar(nu)) throw new Melding('Deze giveaway is afgelopen.');
    nu.participants = [...new Set([...(nu.participants ?? []), member.id])];
    await bewaar(client, guild.id, nu);
    return nu;
  });
  await herteken(client, guild, g).catch((error) => logger.warn(`Giveaway bijwerken mislukt: ${error.message}`));
  return prive(`🎉 Je doet mee voor **${g.prize}**. Succes!`);
});

const eruit = veilig(async (interaction, client, [id]) => {
  const g = await slot(interaction.guildId, async () => {
    const nu = await zoek(client, interaction.guildId, id);
    if (isKlaar(nu)) throw new Melding('Deze giveaway is al afgelopen.');
    nu.participants = (nu.participants ?? []).filter((x) => x !== interaction.user.id);
    await bewaar(client, interaction.guildId, nu);
    return nu;
  });
  await herteken(client, interaction.guild, g).catch(() => {});
  return prive('Je doet niet meer mee.');
});

const deelnemers = veilig(async (interaction, client) => {
  const g = await lees(client, interaction.guildId, interaction.message.id);
  const lijst = g.participants ?? [];
  if (!lijst.length) return prive('Er doet nog niemand mee.');
  return prive(`👥 **${lijst.length}** ${lijst.length === 1 ? 'deelnemer' : 'deelnemers'}\n${noem(lijst.slice(0, 60))}${lijst.length > 60 ? ` en nog ${lijst.length - 60}` : ''}`);
});

const vraagStop = veilig(async (interaction, client) => {
  await alleenTeam(interaction, client);
  const g = await lees(client, interaction.guildId, interaction.message.id);
  if (isKlaar(g)) throw new Melding('Deze giveaway is al afgelopen.');
  return prive(`Nu stoppen en meteen loten voor **${g.prize}**?`, rij(knop(`gstopja:${g.messageId}`, 'Ja, nu loten', '🎲', ButtonStyle.Danger)));
});
const stopNu = veilig(async (interaction, client, [id]) => {
  await alleenTeam(interaction, client);
  await stop(client, interaction.guild, id, interaction.user.id);
  return prive('Gestopt. De winnaars staan in het kanaal.');
});
const vraagOpnieuw = veilig(async (interaction, client) => {
  await alleenTeam(interaction, client);
  const g = await lees(client, interaction.guildId, interaction.message.id);
  return prive(`Nieuwe winnaars kiezen voor **${g.prize}**? De vorige winnaars vallen dan af.`, rij(knop(`gopnieuwja:${g.messageId}`, 'Ja, opnieuw loten', '🎲', ButtonStyle.Danger)));
});
const opnieuwNu = veilig(async (interaction, client, [id]) => {
  await alleenTeam(interaction, client);
  await opnieuw(client, interaction.guild, id, interaction.user.id);
  return prive('Er is opnieuw geloot.');
});

export const GIVEAWAY_KNOPPEN = [
  ['gmee', meedoen], ['guit', eruit], ['gwie', deelnemers], ['gstop', vraagStop], ['gstopja', stopNu], ['gopnieuw', vraagOpnieuw], ['gopnieuwja', opnieuwNu],
  // Knoppen onder giveaways van voor dit systeem.
  ['giveaway_join', meedoen], ['giveaway_end', vraagStop], ['giveaway_reroll', vraagOpnieuw], ['giveaway_view', deelnemers],
].map(([name, execute]) => ({ name, execute }));

/** Voor /gcreate, /gend en /greroll: zelfde controles en nette foutmeldingen. */
export const alsCommando = (actie) => async (interaction) => {
  const { client } = interaction;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    if (!interaction.guild) throw new Melding('Dit werkt alleen in een server.');
    if (!await magGiveaways(client, interaction.member)) throw new Melding('🔒 Alleen het team kan dit.');
    await interaction.editReply({ content: await actie(interaction, client), allowedMentions: { parse: [] } });
  } catch (error) {
    if (!(error instanceof Melding)) logger.error('Giveawaycommando mislukt:', error);
    await interaction.editReply({ content: error instanceof Melding ? `❌ ${error.message}` : 'Dat is niet gelukt. Probeer het zo nog eens.' });
  }
};
