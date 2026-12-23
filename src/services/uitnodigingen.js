// Houdt bij via wiens uitnodiging iemand binnenkomt, door te kijken welke link er een keer vaker is gebruikt.
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, ContainerBuilder, EmbedBuilder, MessageFlags, PermissionFlagsBits as P, SeparatorBuilder, TextDisplayBuilder,
} from 'discord.js';
import { poort } from './verificatie.js';
import { logger } from '../utils/logger.js';

const bekend = new Map(); // server-id -> Map(code -> { uses, max, door, kanaal, weg })
const sleutel = (guildId) => `guild:${guildId}:uitnodigingen`;
const OUD_GENOEG = 7 * 86_400_000; // nepaccounts zijn meestal net gemaakt
const rij = new Map(); // één voor één per server, anders tellen twee binnenkomers dezelfde link

const naarStand = (invite) => ({ uses: invite.uses ?? 0, max: invite.maxUses ?? 0, door: invite.inviterId ?? invite.inviter?.id ?? null, kanaal: invite.channelId ?? invite.channel?.id });

/** De aantallen per link mag de bot per kanaal opvragen, omdat hij kanalen mag beheren. */
async function haalOp(guild, kanaalIds) {
  const stand = new Map();
  for (const id of kanaalIds) {
    const channel = guild.channels.cache.get(id);
    if (!channel?.fetchInvites || !channel.permissionsFor(guild.members.me)?.has([P.ViewChannel, P.ManageChannels])) continue;
    const invites = await channel.fetchInvites({ cache: false });
    for (const invite of invites.values()) stand.set(invite.code, naarStand(invite));
  }
  return stand;
}

async function startServer(client, guild) {
  const lijst = await guild.invites.fetch({ cache: false }).catch(() => null);
  const kanalen = lijst ? new Set(lijst.map((i) => i.channelId ?? i.channel?.id))
    : guild.channels.cache.filter((c) => [ChannelType.GuildText, ChannelType.GuildVoice, ChannelType.GuildAnnouncement].includes(c.type)).keys();
  const stand = await haalOp(guild, kanalen);
  bekend.set(guild.id, stand);
  const data = await client.db.get(sleutel(guild.id), null);
  if (!data) {
    // Wie er al was, is niet meer aan iemand te koppelen. Het totaal per persoon wel.
    const eerder = {};
    for (const { door, uses } of stand.values()) if (door && uses) eerder[door] = (eerder[door] ?? 0) + uses;
    await client.db.set(sleutel(guild.id), { leden: {}, eerder });
  }
  logger.info(`Uitnodigingen: ${stand.size} links bekend in ${guild.name}`);
}

export function startUitnodigingen(client) {
  (async () => { for (const guild of client.guilds.cache.values()) await startServer(client, guild); })()
    .catch((error) => logger.warn(`Uitnodigingen laden mislukt: ${error.message}`));
}

export function inviteErbij(invite) {
  if (!bekend.has(invite.guild.id)) bekend.set(invite.guild.id, new Map());
  bekend.get(invite.guild.id).set(invite.code, naarStand(invite));
}

export function inviteWeg(invite) {
  const oud = bekend.get(invite.guild.id)?.get(invite.code);
  if (oud) oud.weg = Date.now(); // een link voor één keer verdwijnt vlak voor of na het binnenkomen
}

async function zoekGebruikte(guild) {
  const oud = bekend.get(guild.id) ?? new Map();
  const nieuw = await haalOp(guild, new Set([...oud.values()].map((i) => i.kanaal)));
  let gevonden = null;
  for (const [code, stand] of nieuw) {
    const was = oud.get(code)?.uses ?? 0;
    if (stand.uses <= was) continue;
    if (gevonden) { stand.uses = was; continue; } // hoort bij de volgende binnenkomer
    gevonden = { code, door: stand.door };
    stand.uses = was + 1; // twee tegelijk via dezelfde link: de tweede telt zo ook mee
  }
  if (!gevonden) {
    const op = [...oud].filter(([code, i]) => !nieuw.has(code) && i.max > 0 && i.uses + 1 >= i.max && (!i.weg || Date.now() - i.weg < 15_000));
    if (op.length === 1) gevonden = { code: op[0][0], door: op[0][1].door };
  }
  bekend.set(guild.id, nieuw);
  return gevonden;
}

/** Zoekt uit wie dit lid uitnodigde en onthoudt het. Geeft een regel voor het logboek terug, of null. */
export function verwerkBinnenkomst(member) {
  const { guild, client } = member;
  const taak = (rij.get(guild.id) ?? Promise.resolve()).then(async () => {
    if (member.user.bot) return null;
    const link = await zoekGebruikte(guild);
    if (!link?.door) return '**Uitgenodigd door:** onbekend';
    const data = await client.db.get(sleutel(guild.id), null) ?? { leden: {}, eerder: {} };
    const terug = data.leden[member.id];
    // Opnieuw binnenkomen telt niet dubbel, en jezelf uitnodigen telt niet mee.
    if (!terug && link.door !== member.id) {
      data.leden[member.id] = { door: link.door, code: link.code, op: Date.now() };
      await client.db.set(sleutel(guild.id), data);
    }
    const aantal = Object.entries(data.leden).filter(([id, i]) => i.door === link.door && guild.members.cache.has(id)).length;
    return `**Uitgenodigd door:** <@${link.door}> (${aantal} ${aantal === 1 ? 'uitnodiging' : 'uitnodigingen'})${terug ? ', was al eerder lid' : ''}`;
  }).catch((error) => { logger.warn(`Uitnodiging zoeken mislukt: ${error.message}`); return null; });
  rij.set(guild.id, taak);
  return taak;
}

async function tellingen(client, guild) {
  const data = await client.db.get(sleutel(guild.id), null) ?? { leden: {}, eerder: {} };
  const rolId = (await poort(client, guild.id))?.rolId;
  const per = {};
  const van = (id) => (per[id] ??= { er: 0, geverifieerd: 0, geldig: 0, weg: 0, eerder: 0 });
  for (const [id, { door, op }] of Object.entries(data.leden)) {
    const lid = guild.members.cache.get(id);
    if (!lid) van(door).weg++;
    else {
      van(door).er++;
      if (rolId && !lid.roles.cache.has(rolId)) continue;
      van(door).geverifieerd++;
      if (op - lid.user.createdTimestamp >= OUD_GENOEG) van(door).geldig++;
    }
  }
  for (const [id, n] of Object.entries(data.eerder ?? {})) van(id).eerder = n;
  return { per, data };
}

export async function toonUitnodigingen(client, guild, member) {
  const { per, data } = await tellingen(client, guild);
  const mij = per[member.id] ?? { er: 0, geverifieerd: 0, geldig: 0, weg: 0, eerder: 0 };
  const door = data.leden[member.id]?.door;
  const regels = [`<@${member.id}> heeft **${mij.er}** ${mij.er === 1 ? 'lid binnengehaald dat er nog is' : 'leden binnengehaald die er nog zijn'}.`, `✅ Geverifieerd: **${mij.geverifieerd}**`, `🎁 Telt mee voor beloningen en giveaways: **${mij.geldig}**`, `➖ Weer weggegaan: **${mij.weg}**`];
  if (mij.eerder) regels.push(`-# Voordat ik ging tellen, waren deze links al ${mij.eerder} keer gebruikt.`);
  if (!data.beloond?.[member.id]) regels.push('-# Bij 5 geverifieerde leden krijg je 💎 VIP. Accounts die bij binnenkomst jonger dan een week waren, tellen niet mee.');
  if (door) regels.push(`-# Zelf uitgenodigd door <@${door}>.`);
  return { embeds: [new EmbedBuilder().setColor(0x43d17a).setTitle('📨 Uitnodigingen').setDescription(regels.join('\n'))] };
}

export async function topUitnodigingen(client, guild) {
  const { per } = await tellingen(client, guild);
  const lijst = Object.entries(per).filter(([, n]) => n.er).sort((a, b) => b[1].geverifieerd - a[1].geverifieerd || b[1].er - a[1].er).slice(0, 10)
    .map(([id, n], i) => `**${i + 1}.** <@${id}> - **${n.geverifieerd}** geverifieerd${n.er > n.geverifieerd ? `, ${n.er - n.geverifieerd} nog niet` : ''}${n.weg ? `, ${n.weg} weg` : ''}`);
  return { embeds: [new EmbedBuilder().setColor(0x43d17a).setTitle('📨 Meeste uitnodigingen').setDescription(lijst.join('\n') || 'Er is nog niemand binnengekomen sinds ik tel.')] };
}

/** Uitnodigingen die meetellen voor de beloning: nog in de server, geverifieerd en met een account van minstens een week oud. */
export async function geldigeUitnodigingen(client, guild, lidId) {
  const data = await client.db.get(sleutel(guild.id), null);
  const door = data?.leden?.[lidId]?.door;
  if (!door) return { door: null };
  const rolId = (await poort(client, guild.id))?.rolId;
  const aantal = Object.entries(data.leden).filter(([id, i]) => {
    const lid = i.door === door && guild.members.cache.get(id);
    return lid && (id === lidId || !rolId || lid.roles.cache.has(rolId)) && i.op - lid.user.createdTimestamp >= OUD_GENOEG;
  }).length;
  return { door, aantal, beloond: Boolean(data.beloond?.[door]) };
}

export async function zetBeloond(client, guild, door) {
  const data = await client.db.get(sleutel(guild.id), null);
  if (data) await client.db.set(sleutel(guild.id), { ...data, beloond: { ...data.beloond, [door]: Date.now() } });
}

export const aantalGeldig = async (client, guild, lidId) => (await tellingen(client, guild)).per[lidId]?.geldig ?? 0;

// ---- Het kanaal invites: wie bracht wie binnen, met onderaan altijd de stand ----

const bordSleutel = (guildId) => `guild:${guildId}:invitebord`;
const bordRij = new Map();

async function inviteKanaal(client, guild) {
  const id = (await client.db.get(`guild:${guild.id}:stand`, null))?.kanalen?.invites?.id;
  const channel = guild.channels.cache.get(id);
  return channel?.permissionsFor(guild.members.me)?.has([P.ViewChannel, P.SendMessages]) ? channel : null;
}

async function bord(client, guild) {
  const { per } = await tellingen(client, guild);
  const top = Object.entries(per).filter(([, n]) => n.geverifieerd).sort((a, b) => b[1].geverifieerd - a[1].geverifieerd).slice(0, 5);
  const regels = top.map(([id, n], i) => `${['🥇', '🥈', '🥉'][i] ?? `**${i + 1}.**`} <@${id}> · **${n.geverifieerd}**`);
  return {
    flags: MessageFlags.IsComponentsV2,
    components: [new ContainerBuilder().setAccentColor(0x43d17a)
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(`### 📨 Wie haalt de meeste mensen binnen?\n${regels.join('\n') || 'Nog niemand. Jij kunt de eerste zijn!'}`))
      .addSeparatorComponents(new SeparatorBuilder())
      .addTextDisplayComponents(new TextDisplayBuilder().setContent('🎁 Bij **5** uitnodigingen krijg je 💎 VIP.\n-# Iemand telt mee na de verificatie, zolang diegene in de server blijft. Voor VIP en giveaways moet het account bij binnenkomst ook minstens een week oud zijn.'))
      .addActionRowComponents(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('mijninvites').setLabel('Mijn uitnodigingen').setEmoji('📨').setStyle(ButtonStyle.Secondary)))],
    allowedMentions: { parse: [] },
  };
}

/** Plaatst een regel (mag leeg) en zet de stand er opnieuw onder. */
export function werkBordBij(client, guild, regel = null) {
  const taak = (bordRij.get(guild.id) ?? Promise.resolve()).then(async () => {
    const channel = await inviteKanaal(client, guild);
    if (!channel) return;
    if (regel) await channel.send({ content: regel, allowedMentions: { parse: [] } });
    const oud = await client.db.get(bordSleutel(guild.id), null);
    const nieuw = await channel.send(await bord(client, guild));
    await client.db.set(bordSleutel(guild.id), nieuw.id);
    if (oud) await channel.messages.delete(oud).catch(() => {});
  }).catch((error) => logger.warn(`Invitebord bijwerken mislukt: ${error.message}`));
  bordRij.set(guild.id, taak);
  return taak;
}

const zoveel = (n) => `**${n}** ${n === 1 ? 'uitnodiging' : 'uitnodigingen'}`;

/** Na de verificatie, zodat nepaccounts en raids het kanaal niet vullen. */
export async function meldBinnen(member) {
  const { client, guild } = member;
  try {
    await rij.get(guild.id);
    const { per, data } = await tellingen(client, guild);
    const door = data.leden[member.id]?.door;
    await werkBordBij(client, guild, door
      ? `📥 <@${member.id}> is uitgenodigd door <@${door}>, die nu ${zoveel(per[door]?.geverifieerd ?? 0)} heeft.`
      : `📥 <@${member.id}> is binnen. Ik weet niet via wie.`);
  } catch (error) {
    logger.warn(`Binnenkomst melden mislukt: ${error.message}`);
  }
}

export async function meldWeg(member) {
  const { client, guild } = member;
  try {
    const { per, data } = await tellingen(client, guild);
    const door = data.leden[member.id]?.door;
    const rolId = (await poort(client, guild.id))?.rolId;
    if (!door || (rolId && !member.roles?.cache.has(rolId))) return; // telde niet mee
    const naam = (member.displayName ?? member.user.username).replace(/[*_`~|\\]/g, '');
    await werkBordBij(client, guild, `📤 **${naam}** is weg. <@${door}> heeft nu nog ${zoveel(per[door]?.geverifieerd ?? 0)}.`);
  } catch (error) {
    logger.warn(`Vertrek melden mislukt: ${error.message}`);
  }
}

export async function knopMijnInvites(interaction, client) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  await interaction.editReply(await toonUitnodigingen(client, interaction.guild, interaction.member));
}
