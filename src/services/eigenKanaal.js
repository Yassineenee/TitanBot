// Tijdelijke spraakkanalen: de eigenaar regelt zijn eigen kanaal met knoppen of met ,vc-commando's.
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, LabelBuilder, MessageFlags, ModalBuilder,
  PermissionFlagsBits as P, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder,
} from 'discord.js';
import { getJoinToCreateConfig, getTemporaryChannelInfo, saveJoinToCreateConfig } from '../utils/database.js';
import { createEmbed } from '../utils/embeds.js';
import { logger } from '../utils/logger.js';

const HERNOEM_VENSTER_MS = 10 * 60 * 1000;
const hernoemd = new Map(); // kanaal-id -> tijdstippen; Discord staat 2 naamswijzigingen per 10 minuten toe

const KNOPPEN = [
  ['naam', '✏️', 'Naam'], ['limiet', '👥', 'Limiet'], ['slot', '🔒', 'Slot'], ['verberg', '👻', 'Verbergen'],
  ['toelaten', '✅', 'Toelaten'], ['kick', '🚫', 'Kicken'], ['overdragen', '👑', 'Overdragen'], ['claim', '🙋', 'Claimen'],
];

const OWO_BOT = '408785106942164992';
/** De rol van de OwO-bot, of undefined als die niet in de server zit. */
export const owoRol = (guild) => guild.roles.cache.find((role) => role.tags?.botId === OWO_BOT);

export function startRechten(guild, ownerId) {
  const owo = owoRol(guild);
  return [
    ...(owo ? [{ id: owo.id, deny: [P.ViewChannel] }] : []), // OwO hoort alleen in het kanaal owo
    { id: ownerId, allow: [P.ViewChannel, P.Connect, P.Speak] },
    // De bot houdt eigen toegang, ook als het kanaal op slot gaat of verborgen wordt.
    { id: guild.members.me.id, allow: [P.ViewChannel, P.Connect, P.SendMessages, P.EmbedLinks, P.ManageChannels, P.MoveMembers] },
  ];
}

export function kanaalNaam(template, member) {
  const values = {
    '{username}': member.user.username, '{user_tag}': member.user.tag, '{display_name}': member.displayName,
    '{displayName}': member.displayName, '{guild_name}': member.guild.name, '{guildName}': member.guild.name,
  };
  return Object.entries(values).reduce((name, [key, value]) => name.replaceAll(key, value), template).trim().slice(0, 100)
    || `Kanaal van ${member.displayName}`.slice(0, 100);
}

const geweigerd = (channel, bit) => Boolean(channel.permissionOverwrites.cache.get(channel.guild.id)?.deny.has(bit));

export function bouwPaneel(channel, ownerId) {
  const opSlot = geweigerd(channel, P.Connect);
  const verborgen = geweigerd(channel, P.ViewChannel);
  const embed = createEmbed({
    title: 'Jouw spraakkanaal',
    description: 'Met deze knoppen regel je het kanaal. Alleen de eigenaar kan ze gebruiken.\n'
      + 'Typen kan ook, bijvoorbeeld `,vc lock`. Alle commando\'s zie je met `,vc help`.\n'
      + 'Is de eigenaar weg? Dan kan iemand in het kanaal het overnemen met **Claimen**.',
    fields: [
      { name: 'Eigenaar', value: `<@${ownerId}>`, inline: true },
      { name: 'Limiet', value: channel.userLimit ? `${channel.userLimit}` : 'Geen', inline: true },
      { name: 'Toegang', value: `${opSlot ? 'Op slot' : 'Open'}${verborgen ? ', verborgen' : ''}`, inline: true },
    ],
  });
  const label = { slot: opSlot ? ['🔓', 'Van slot'] : null, verberg: verborgen ? ['👁️', 'Tonen'] : null };
  const buttons = KNOPPEN.map(([id, emoji, text]) => new ButtonBuilder()
    .setCustomId(`ek:${id}`)
    .setEmoji(label[id]?.[0] ?? emoji)
    .setLabel(label[id]?.[1] ?? text)
    .setStyle(ButtonStyle.Secondary));
  return {
    embeds: [embed],
    components: [0, 4].map((start) => new ActionRowBuilder().addComponents(buttons.slice(start, start + 4))),
  };
}

export async function plaatsPaneel(channel, ownerId) {
  const paneel = await channel.send({ content: `<@${ownerId}>`, ...bouwPaneel(channel, ownerId), allowedMentions: { users: [ownerId] } });
  // Onthoud het bericht, zodat ook de ,vc-commando's het paneel kunnen bijwerken.
  const config = await getJoinToCreateConfig(channel.client, channel.guild.id);
  if (!config.temporaryChannels[channel.id]) return;
  config.temporaryChannels[channel.id].paneelId = paneel.id;
  await saveJoinToCreateConfig(channel.client, channel.guild.id, config);
}

/** Ruimt lege kanalen op die zijn blijven staan, bijvoorbeeld na een herstart van de bot. */
export async function ruimLegeKanalenOp(client, guild) {
  const config = await getJoinToCreateConfig(client, guild.id);
  let changed = false;
  for (const [id, info] of Object.entries(config.temporaryChannels)) {
    const channel = guild.channels.cache.get(id);
    if (channel && (channel.members.size > 0 || Date.now() - (info.createdAt ?? 0) < 30_000)) continue;
    if (channel) await channel.delete('Tijdelijk spraakkanaal - leeg').catch((e) => logger.warn(`Opruimen mislukt: ${e.message}`));
    delete config.temporaryChannels[id];
    changed = true;
  }
  if (changed) await saveJoinToCreateConfig(client, guild.id, config);
}

const antwoord = (interaction, content) => (interaction.deferred || interaction.replied
  ? interaction.editReply({ content })
  : interaction.reply({ content, flags: MessageFlags.Ephemeral }));

async function zetEigenaar(client, channel, oudeId, nieuweId) {
  const config = await getJoinToCreateConfig(client, channel.guild.id);
  if (!config.temporaryChannels[channel.id]) return false;
  config.temporaryChannels[channel.id].ownerId = nieuweId;
  if (!await saveJoinToCreateConfig(client, channel.guild.id, config)) return false;
  await channel.permissionOverwrites.edit(nieuweId, { ViewChannel: true, Connect: true, Speak: true });
  // De vorige eigenaar houdt toegang; blokkeren kan daarna met Kicken.
  logger.info(`Eigenaar van ${channel.id} gewijzigd van ${oudeId} naar ${nieuweId}`);
  return true;
}

/** Geeft { channel, info } terug, of null als deze persoon het kanaal niet mag bedienen. */
async function controleer(interaction, client, actie) {
  const { channel, member, guild } = interaction;
  const info = guild && channel?.isVoiceBased() ? await getTemporaryChannelInfo(client, guild.id, channel.id) : null;
  if (!info) {
    await antwoord(interaction, 'Dit is geen tijdelijk spraakkanaal (meer).');
    return null;
  }
  if (actie === 'claim') return { channel, info };
  if (info.ownerId !== member.id && !member.permissions.has(P.ManageChannels)) {
    await antwoord(interaction, `Alleen de eigenaar (<@${info.ownerId}>) kan dit kanaal bedienen.`);
    return null;
  }
  return { channel, info };
}

const vernieuw = (channel, berichtId, ownerId) => (berichtId
  ? channel.messages.edit(berichtId, bouwPaneel(channel, ownerId)).catch((error) => logger.warn(`Paneel bijwerken mislukt: ${error.message}`))
  : null);

/** Zet het slot of verbergen aan of uit. */
async function zetToegang(channel, actie, aan) {
  const naam = actie === 'slot' ? 'Connect' : 'ViewChannel';
  if (aan) {
    // Wie al in het kanaal zit, houdt toegang.
    for (const member of channel.members.values()) {
      if (!member.user.bot) await channel.permissionOverwrites.edit(member.id, { ViewChannel: true, Connect: true });
    }
  }
  await channel.permissionOverwrites.edit(channel.guild.id, { [naam]: aan ? false : null });
  return actie === 'slot'
    ? (aan ? '🔒 Het kanaal is op slot. Gebruik **Toelaten** of `,vc permit` om iemand binnen te laten.' : '🔓 Iedereen kan er weer in.')
    : (aan ? '👻 Het kanaal is verborgen voor anderen.' : '👁️ Iedereen kan het kanaal weer zien.');
}

async function hernoem(channel, invoer) {
  const naam = invoer.replace(/\s+/g, ' ').trim().slice(0, 100);
  if (!naam) return 'Vul een naam in.';
  const recent = (hernoemd.get(channel.id) ?? []).filter((time) => Date.now() - time < HERNOEM_VENSTER_MS);
  if (recent.length >= 2) {
    const over = Math.ceil((recent[0] + HERNOEM_VENSTER_MS - Date.now()) / 60_000);
    return `Discord staat maar 2 nieuwe namen per 10 minuten toe. Probeer het over ${over} min. opnieuw.`;
  }
  hernoemd.set(channel.id, [...recent, Date.now()]);
  setTimeout(() => hernoemd.delete(channel.id), HERNOEM_VENSTER_MS * 2).unref();
  await channel.setName(naam);
  return '✏️ De naam is aangepast.';
}

async function zetLimiet(channel, invoer) {
  if (!/^\d{1,2}$/.test(invoer.trim())) return 'Vul een getal in van 0 tot 99.';
  const limiet = Number(invoer);
  await channel.setUserLimit(limiet);
  return limiet ? `👥 Er kunnen nu maximaal ${limiet} leden in.` : '👥 Er is geen limiet meer.';
}

async function claim(client, channel, info, userId) {
  if (info.ownerId === userId) return { tekst: 'Dit kanaal is al van jou.' };
  if (!channel.members.has(userId)) return { tekst: 'Ga eerst zelf in het spraakkanaal zitten.' };
  if (channel.members.has(info.ownerId)) return { tekst: `De eigenaar (<@${info.ownerId}>) is er nog, dus je kunt het kanaal niet overnemen.` };
  const gelukt = await zetEigenaar(client, channel, info.ownerId, userId);
  return gelukt
    ? { tekst: '🙋 Dit kanaal is nu van jou.', ownerId: userId }
    : { tekst: 'Overnemen is niet gelukt. Probeer het opnieuw.' };
}

/** Toelaten, kicken of overdragen voor een of meer leden. */
async function metLeden(client, channel, actie, userIds, ownerId, doorId) {
  const goed = [];
  const fout = [];
  for (const id of userIds) {
    const member = await channel.guild.members.fetch(id).catch(() => null);
    if (!member) { fout.push(`<@${id}> zit niet in de server`); continue; }
    if (actie === 'toelaten') {
      await channel.permissionOverwrites.edit(id, { ViewChannel: true, Connect: true });
      goed.push(id);
    } else if (actie === 'kick') {
      if (id === ownerId || id === doorId) { fout.push('de eigenaar of jezelf kun je niet kicken'); continue; }
      if (id === client.user.id || member.permissions.has(P.MoveMembers) || member.permissions.has(P.KickMembers)) {
        fout.push(`<@${id}> hoort bij het team`); continue;
      }
      await channel.permissionOverwrites.edit(id, { Connect: false });
      if (member.voice.channelId === channel.id) await member.voice.disconnect('Gekickt door de eigenaar van het kanaal');
      goed.push(id);
    } else if (member.user.bot || !channel.members.has(id)) {
      fout.push(`<@${id}> moet eerst in het spraakkanaal zitten`);
    } else if (await zetEigenaar(client, channel, ownerId, id)) {
      ownerId = id;
      goed.push(id);
    } else fout.push('opslaan is mislukt');
  }
  const namen = goed.map((id) => `<@${id}>`).join(', ');
  const klaar = {
    toelaten: `✅ ${namen} mag erin.`,
    kick: `🚫 ${namen} is eruit gezet en kan niet terugkomen. Met **Toelaten** of \`,vc permit\` draai je dat terug.`,
    overdragen: `👑 ${namen} is nu de eigenaar.`,
  };
  const tekst = [goed.length ? klaar[actie] : null, fout.length ? `Niet gelukt: ${fout.join('; ')}.` : null].filter(Boolean).join('\n');
  return { tekst, ownerId };
}

const tekstModal = (id, titel, label, options) => {
  const input = new TextInputBuilder().setCustomId('waarde').setStyle(TextInputStyle.Short).setRequired(true)
    .setMaxLength(options.max).setPlaceholder(options.voorbeeld);
  if (options.waarde) input.setValue(options.waarde);
  return new ModalBuilder().setCustomId(`ek_modal:${id}`).setTitle(titel)
    .addLabelComponents(new LabelBuilder().setLabel(label).setTextInputComponent(input));
};
const ledenModal = (id, titel, label, max) => new ModalBuilder().setCustomId(`ek_modal:${id}`).setTitle(titel)
  .addLabelComponents(new LabelBuilder().setLabel(label).setUserSelectMenuComponent(
    new UserSelectMenuBuilder().setCustomId('leden').setMinValues(1).setMaxValues(max).setRequired(true),
  ));

function opent(actie, channel) {
  switch (actie) {
    case 'naam': return tekstModal('naam', 'Kanaal hernoemen', 'Nieuwe naam', { max: 100, voorbeeld: 'Bijv. Chillen', waarde: channel.name });
    case 'limiet': return tekstModal('limiet', 'Ledenlimiet instellen', 'Aantal leden (0 = geen limiet)', { max: 2, voorbeeld: '0 tot 99', waarde: `${channel.userLimit}` });
    case 'toelaten': return ledenModal('toelaten', 'Leden toelaten', 'Wie mag erin?', 10);
    case 'kick': return ledenModal('kick', 'Leden kicken', 'Wie moet eruit?', 10);
    case 'overdragen': return ledenModal('overdragen', 'Kanaal overdragen', 'Wie wordt de nieuwe eigenaar?', 1);
    default: return null;
  }
}

async function metFoutmelding(interaction, actie) {
  try {
    await actie();
  } catch (error) {
    logger.error('Eigen kanaal bedienen mislukt:', error);
    await antwoord(interaction, 'Dat is niet gelukt. Controleer of ik de rechten Kanalen beheren, Rollen beheren en Leden verplaatsen heb.').catch(() => {});
  }
}

export async function behandelKnop(interaction, client, [actie]) {
  await metFoutmelding(interaction, async () => {
    const doel = await controleer(interaction, client, actie);
    if (!doel) return;
    const { channel, info } = doel;

    const modal = opent(actie, channel);
    if (modal) {
      await interaction.showModal(modal);
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    let { ownerId } = info;
    let tekst;
    if (actie === 'claim') {
      const uitkomst = await claim(client, channel, info, interaction.user.id);
      tekst = uitkomst.tekst;
      ownerId = uitkomst.ownerId ?? ownerId;
    } else if (actie === 'slot' || actie === 'verberg') {
      tekst = await zetToegang(channel, actie, !geweigerd(channel, actie === 'slot' ? P.Connect : P.ViewChannel));
    } else return;
    await vernieuw(channel, interaction.message?.id, ownerId);
    await antwoord(interaction, tekst);
  });
}

export async function behandelModal(interaction, client, [actie]) {
  await metFoutmelding(interaction, async () => {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const doel = await controleer(interaction, client, actie);
    if (!doel) return;
    const { channel } = interaction;
    let { ownerId } = doel.info;
    let tekst;
    if (actie === 'naam') tekst = await hernoem(channel, interaction.fields.getTextInputValue('waarde'));
    else if (actie === 'limiet') tekst = await zetLimiet(channel, interaction.fields.getTextInputValue('waarde'));
    else {
      const ids = [...interaction.fields.getSelectedUsers('leden').keys()];
      ({ tekst, ownerId } = await metLeden(client, channel, actie, ids, ownerId, interaction.user.id));
    }
    await vernieuw(channel, interaction.message?.id, ownerId);
    await antwoord(interaction, tekst);
  });
}

// ---- Commando's: ,vc lock, ,vc permit @naam enzovoort ----

const COMMANDOS = {
  lock: 'slot', slot: 'slot', unlock: 'open', open: 'open',
  hide: 'verberg', verberg: 'verberg', unhide: 'toon', show: 'toon', toon: 'toon',
  permit: 'toelaten', allow: 'toelaten', toelaten: 'toelaten',
  kick: 'kick', reject: 'kick', ban: 'kick',
  name: 'naam', rename: 'naam', naam: 'naam', limit: 'limiet', limiet: 'limiet',
  transfer: 'overdragen', overdragen: 'overdragen', claim: 'claim', help: 'help',
};

export const HULP = [
  '`,vc lock` / `,vc unlock` - op slot of weer open',
  '`,vc hide` / `,vc unhide` - verbergen of weer tonen',
  '`,vc permit @naam` - iemand toelaten',
  '`,vc kick @naam` - iemand eruit zetten en blokkeren',
  '`,vc name Nieuwe naam` - kanaal hernoemen',
  '`,vc limit 5` - ledenlimiet, 0 is geen limiet',
  '`,vc transfer @naam` - iemand anders eigenaar maken',
  '`,vc claim` - overnemen als de eigenaar weg is',
].join('\n');

/** Zoekt leden op vermelding, id of exacte naam. */
function zoekLeden(guild, invoer) {
  const ids = [...invoer.matchAll(/<@!?(\d{17,20})>|(?<!\S)(\d{17,20})(?!\S)/g)].map((match) => match[1] ?? match[2]);
  if (ids.length) return [...new Set(ids)].slice(0, 10);
  const naam = invoer.replace(/^@/, '').trim().toLowerCase();
  if (!naam) return [];
  const gevonden = guild.members.cache.filter((member) => [member.user.username, member.user.globalName, member.displayName]
    .some((value) => value?.toLowerCase() === naam));
  return gevonden.size === 1 ? [gevonden.first().id] : [];
}

/** Verwerkt een bericht dat met ,vc begint. Geeft true terug als het bericht is afgehandeld. */
export async function behandelBericht(message, client) {
  const match = message.content.match(/^,\s?vc(?:\s+(\S+)(?:\s+([\s\S]*))?)?\s*$/i);
  if (!match) return false;
  const actie = COMMANDOS[(match[1] ?? 'help').toLowerCase()];
  const invoer = (match[2] ?? '').trim();
  const zeg = (content) => message.reply({ content, allowedMentions: { parse: [], repliedUser: false } })
    .catch((error) => logger.warn(`Antwoord op ,vc mislukt: ${error.message}`));

  try {
    if (!actie) return await zeg('Dat commando ken ik niet. Typ `,vc help` voor de lijst.'), true;
    if (actie === 'help') return await zeg(`**Commando's voor je eigen spraakkanaal**\n${HULP}`), true;

    const { guild, member } = message;
    const channel = member?.voice.channel;
    const info = channel ? await getTemporaryChannelInfo(client, guild.id, channel.id) : null;
    if (!info) return await zeg('Ga eerst in je eigen spraakkanaal zitten. Dat maak je met **nieuw kanaal**.'), true;
    if (actie !== 'claim' && info.ownerId !== member.id && !member.permissions.has(P.ManageChannels)) {
      return await zeg(`Alleen de eigenaar (<@${info.ownerId}>) kan dit kanaal bedienen.`), true;
    }

    let { ownerId } = info;
    let tekst;
    if (actie === 'slot' || actie === 'open') tekst = await zetToegang(channel, 'slot', actie === 'slot');
    else if (actie === 'verberg' || actie === 'toon') tekst = await zetToegang(channel, 'verberg', actie === 'verberg');
    else if (actie === 'naam') tekst = await hernoem(channel, invoer);
    else if (actie === 'limiet') tekst = await zetLimiet(channel, invoer);
    else if (actie === 'claim') {
      const uitkomst = await claim(client, channel, info, member.id);
      tekst = uitkomst.tekst;
      ownerId = uitkomst.ownerId ?? ownerId;
    } else {
      const ids = zoekLeden(guild, invoer);
      if (!ids.length) return await zeg(`Wie bedoel je? Vermeld iemand, bijvoorbeeld \`,vc ${match[1].toLowerCase()} @naam\`.`), true;
      if (actie === 'overdragen' && ids.length > 1) return await zeg('Je kunt het kanaal aan één persoon overdragen.'), true;
      ({ tekst, ownerId } = await metLeden(client, channel, actie, ids, ownerId, member.id));
    }
    await vernieuw(channel, info.paneelId, ownerId);
    await zeg(tekst);
  } catch (error) {
    logger.error(',vc-commando mislukt:', error);
    await zeg('Dat is niet gelukt. Controleer of ik de rechten Kanalen beheren, Rollen beheren en Leden verplaatsen heb.');
  }
  return true;
}
