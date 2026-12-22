// Bedieningspaneel voor tijdelijke spraakkanalen: de eigenaar regelt zijn eigen kanaal met knoppen.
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

export function startRechten(guild, ownerId) {
  return [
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
    .setStyle(id === 'kick' ? ButtonStyle.Danger : ButtonStyle.Secondary));
  return {
    embeds: [embed],
    components: [0, 4].map((start) => new ActionRowBuilder().addComponents(buttons.slice(start, start + 4))),
  };
}

export async function plaatsPaneel(channel, ownerId) {
  await channel.send({ content: `<@${ownerId}>`, ...bouwPaneel(channel, ownerId), allowedMentions: { users: [ownerId] } });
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

const vernieuw = (interaction, channel, ownerId) => interaction.message?.edit(bouwPaneel(channel, ownerId))
  .catch((error) => logger.warn(`Paneel bijwerken mislukt: ${error.message}`));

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

    if (actie === 'slot' || actie === 'verberg') {
      const [bit, naam] = actie === 'slot' ? [P.Connect, 'Connect'] : [P.ViewChannel, 'ViewChannel'];
      const aan = !geweigerd(channel, bit);
      if (aan) {
        // Wie al in het kanaal zit, houdt toegang.
        for (const member of channel.members.values()) {
          if (!member.user.bot) await channel.permissionOverwrites.edit(member.id, { ViewChannel: true, Connect: true });
        }
      }
      await channel.permissionOverwrites.edit(channel.guild.id, { [naam]: aan ? false : null });
      await vernieuw(interaction, channel, info.ownerId);
      const tekst = actie === 'slot'
        ? (aan ? '🔒 Het kanaal is op slot. Gebruik **Toelaten** om iemand binnen te laten.' : '🔓 Iedereen kan er weer in.')
        : (aan ? '👻 Het kanaal is verborgen voor anderen.' : '👁️ Iedereen kan het kanaal weer zien.');
      await antwoord(interaction, tekst);
      return;
    }

    if (actie === 'claim') {
      if (info.ownerId === interaction.user.id) return void await antwoord(interaction, 'Dit kanaal is al van jou.');
      if (!channel.members.has(interaction.user.id)) return void await antwoord(interaction, 'Ga eerst zelf in het spraakkanaal zitten.');
      if (channel.members.has(info.ownerId)) return void await antwoord(interaction, `De eigenaar (<@${info.ownerId}>) is er nog, dus je kunt het kanaal niet overnemen.`);
      const gelukt = await zetEigenaar(client, channel, info.ownerId, interaction.user.id);
      if (gelukt) await vernieuw(interaction, channel, interaction.user.id);
      await antwoord(interaction, gelukt ? '🙋 Dit kanaal is nu van jou.' : 'Overnemen is niet gelukt. Probeer het opnieuw.');
    }
  });
}

export async function behandelModal(interaction, client, [actie]) {
  await metFoutmelding(interaction, async () => {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const doel = await controleer(interaction, client, actie);
    if (!doel) return;
    const { channel, guild } = interaction;
    let { ownerId } = doel.info;
    let tekst;

    if (actie === 'naam') {
      const naam = interaction.fields.getTextInputValue('waarde').replace(/\s+/g, ' ').trim();
      const recent = (hernoemd.get(channel.id) ?? []).filter((time) => Date.now() - time < HERNOEM_VENSTER_MS);
      if (!naam) return void await antwoord(interaction, 'Vul een naam in.');
      if (recent.length >= 2) {
        const over = Math.ceil((recent[0] + HERNOEM_VENSTER_MS - Date.now()) / 60_000);
        return void await antwoord(interaction, `Discord staat maar 2 nieuwe namen per 10 minuten toe. Probeer het over ${over} min. opnieuw.`);
      }
      hernoemd.set(channel.id, [...recent, Date.now()]);
      setTimeout(() => hernoemd.delete(channel.id), HERNOEM_VENSTER_MS * 2).unref();
      await channel.setName(naam);
      tekst = '✏️ De naam is aangepast.';
    } else if (actie === 'limiet') {
      const invoer = interaction.fields.getTextInputValue('waarde').trim();
      if (!/^\d{1,2}$/.test(invoer)) return void await antwoord(interaction, 'Vul een getal in van 0 tot 99.');
      await channel.setUserLimit(Number(invoer));
      tekst = Number(invoer) ? `👥 Er kunnen nu maximaal ${Number(invoer)} leden in.` : '👥 Er is geen limiet meer.';
    } else {
      const gekozen = [...interaction.fields.getSelectedUsers('leden').values()];
      const goed = [];
      const fout = [];
      for (const user of gekozen) {
        const member = await guild.members.fetch(user.id).catch(() => null);
        if (!member) { fout.push(`<@${user.id}> zit niet in de server`); continue; }
        if (actie === 'toelaten') {
          await channel.permissionOverwrites.edit(member.id, { ViewChannel: true, Connect: true });
          goed.push(member);
        } else if (actie === 'kick') {
          if (member.id === ownerId || member.id === interaction.user.id) { fout.push('de eigenaar of jezelf kun je niet kicken'); continue; }
          if (member.id === client.user.id || member.permissions.has(P.MoveMembers) || member.permissions.has(P.KickMembers)) {
            fout.push(`<@${member.id}> hoort bij het team`); continue;
          }
          await channel.permissionOverwrites.edit(member.id, { Connect: false });
          if (member.voice.channelId === channel.id) await member.voice.disconnect('Gekickt door de eigenaar van het kanaal');
          goed.push(member);
        } else if (member.user.bot || !channel.members.has(member.id)) {
          fout.push(`<@${member.id}> moet eerst in het spraakkanaal zitten`);
        } else if (await zetEigenaar(client, channel, ownerId, member.id)) {
          ownerId = member.id;
          goed.push(member);
        } else fout.push('opslaan is mislukt');
      }
      const namen = goed.map((member) => `<@${member.id}>`).join(', ');
      const klaar = { toelaten: `✅ ${namen} mag erin.`, kick: `🚫 ${namen} is eruit gezet en kan niet terugkomen. Met **Toelaten** draai je dat terug.`, overdragen: `👑 ${namen} is nu de eigenaar.` };
      tekst = [goed.length ? klaar[actie] : null, fout.length ? `Niet gelukt: ${fout.join('; ')}.` : null].filter(Boolean).join('\n');
    }
    await vernieuw(interaction, channel, ownerId);
    await antwoord(interaction, tekst);
  });
}
