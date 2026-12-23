// Verificatie: nieuwe mensen zien alleen "verificatie" en "regels" tot ze de som goed hebben.
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, LabelBuilder, MessageFlags, ModalBuilder,
  PermissionFlagsBits as P, PermissionsBitField, SeparatorBuilder, TextDisplayBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { randomInt } from 'node:crypto';
import { getWelcomeConfig, saveWelcomeConfig } from '../utils/database.js';
import { checkRateLimit } from '../utils/rateLimiter.js';
import { logger } from '../utils/logger.js';
import { dichtTot } from './antiraid.js';
import { beloonUitnodiger } from './beloningen.js';
import { logGeverifieerd } from './logkanalen.js';
import { HUISKLEUR, plaatsOfVernieuw } from './panelen.js';
import { meldBinnen } from './uitnodigingen.js';
import { stuurWelkom } from './welkomstkaart.js';

const sleutel = (guildId) => `guild:${guildId}:poort`;
export const poort = async (client, guildId) => await client.db.get(sleutel(guildId), null);

/** Meer dan dit kunnen gewone leden nergens. @everyone, @here en rollen pingen hoort er dus niet bij. */
export const LEDENRECHTEN = new PermissionsBitField([
  P.SendMessages, P.SendMessagesInThreads, P.EmbedLinks, P.AttachFiles, P.AddReactions, P.UseExternalEmojis, P.UseExternalStickers,
  P.ReadMessageHistory, P.UseApplicationCommands, P.UseEmbeddedActivities, P.SendPolls, P.SendVoiceMessages, P.Connect, P.Speak, P.UseVAD,
  P.RequestToSpeak, P.ChangeNickname, P.CreateInstantInvite, P.Stream,
]);

export function verificatiePaneel(regelsId) {
  return {
    flags: MessageFlags.IsComponentsV2,
    components: [new ContainerBuilder().setAccentColor(HUISKLEUR)
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(
        `### Welkom! Nog één stap\nKlik op de knop en maak een klein sommetje. Daarna gaat de hele server voor je open.${regelsId ? `\n-# Door mee te doen ga je akkoord met <#${regelsId}>.` : ''}`,
      ))
      .addSeparatorComponents(new SeparatorBuilder())
      .addActionRowComponents(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('verifieer').setLabel('Verifiëren').setEmoji('✅').setStyle(ButtonStyle.Success),
      ))],
  };
}

const dichtTekst = (tot) => `De verificatie is even dicht. Probeer het <t:${Math.floor(tot / 1000)}:R> opnieuw.`;

export async function openVerificatie(interaction, client) {
  const stand = await poort(client, interaction.guildId);
  if (interaction.member.roles.cache.has(stand?.rolId)) {
    return void await interaction.reply({ content: 'Je bent al geverifieerd.', flags: MessageFlags.Ephemeral });
  }
  const dicht = await dichtTot(client, interaction.guildId);
  if (dicht) return void await interaction.reply({ content: dichtTekst(dicht), flags: MessageFlags.Ephemeral });
  const [a, b] = [randomInt(2, 10), randomInt(2, 10)];
  await interaction.showModal(new ModalBuilder().setCustomId(`verifieer_modal:${a}:${b}`).setTitle('Verifiëren').addLabelComponents(
    new LabelBuilder().setLabel(`Hoeveel is ${a} + ${b}?`).setDescription('Zo weten we dat je geen bot bent').setTextInputComponent(
      new TextInputBuilder().setCustomId('antwoord').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(3),
    ),
  ));
}

export async function rondVerificatieAf(interaction, client, [a, b]) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const { guild, member } = interaction;
  try {
    const dicht = await dichtTot(client, guild.id);
    if (dicht) return void await interaction.editReply(dichtTekst(dicht));
    if (!await checkRateLimit(`${member.id}:verifieer`, 5, 60_000)) return void await interaction.editReply('Te veel pogingen. Wacht even een minuut.');
    if (Number(interaction.fields.getTextInputValue('antwoord').trim()) !== Number(a) + Number(b)) {
      return void await interaction.editReply('Dat klopt niet. Klik nog een keer op de knop voor een nieuwe som.');
    }
    const stand = await poort(client, guild.id);
    const role = guild.roles.cache.get(stand?.rolId);
    if (!role) throw new Error('de rol voor leden bestaat niet meer');
    if (member.roles.cache.has(role.id)) return void await interaction.editReply('Je bent al geverifieerd.');
    await member.roles.add(role, 'Geverifieerd');
    const chat = guild.channels.cache.find((c) => c.name.endsWith('・chat'));
    await interaction.editReply(`✅ Gelukt! Je kunt nu overal bij.${chat ? ` Zeg hallo in <#${chat.id}>.` : ''}`);

    await logGeverifieerd(member);
    await beloonUitnodiger(member);
    meldBinnen(member);
    const welkom = await getWelcomeConfig(client, guild.id);
    const channel = welkom?.enabled ? guild.channels.cache.get(welkom.channelId) : null;
    if (channel?.isTextBased()) await stuurWelkom(member, channel, welkom.welcomePing);
  } catch (error) {
    logger.error('Verificatie mislukt:', error);
    await interaction.editReply('Dat is niet gelukt. Stuur iemand van het team een bericht.').catch(() => {});
  }
}

/**
 * Zet de poort aan. De volgorde is belangrijk: eerst het paneel en de leden, pas daarna verliest iedereen het zicht.
 * Zo raakt niemand buitengesloten als er onderweg iets misgaat.
 */
export async function zetPoortAan(client, guild, { channel, regels, lid, mod }) {
  if (!channel || !lid) throw new Error('het kanaal verificatie of de rol Lid ontbreekt');
  const stand = await poort(client, guild.id) ?? {};
  const bericht = await plaatsOfVernieuw(channel, stand.berichtId, verificatiePaneel(regels?.id));

  const zicht = P.ViewChannel;
  const gewenst = new PermissionsBitField(lid.permissions.bitfield & LEDENRECHTEN.bitfield).add(zicht);
  if (guild.members.me.permissions.has(P.Stream)) gewenst.add(P.Stream); // schermdelen en camera
  if (!lid.permissions.equals(gewenst)) await lid.setPermissions(gewenst, 'Verificatie');
  if (mod) {
    const erbij = [zicht, P.MentionEveryone, P.CreatePublicThreads, P.CreatePrivateThreads].filter((bit) => guild.members.me.permissions.has(bit));
    if (!mod.permissions.has(erbij)) await mod.setPermissions(mod.permissions.add(...erbij), 'Verificatie');
  }

  const iedereen = guild.roles.everyone;
  if (iedereen.permissions.has(zicht)) {
    // Wie er al is, hoeft niet opnieuw te verifiëren.
    for (const member of (await guild.members.fetch()).values()) {
      if (!member.user.bot && !member.permissions.has(P.Administrator) && !member.roles.cache.has(lid.id)) await member.roles.add(lid, 'Was al lid');
    }
  }
  await client.db.set(sleutel(guild.id), { rolId: lid.id, berichtId: bericht.id });
  // De rol komt nu van de verificatie en niet meer vanzelf bij binnenkomst.
  if ((await getWelcomeConfig(client, guild.id)).roleIds?.length) await saveWelcomeConfig(client, guild.id, { roleIds: [] });

  const over = new PermissionsBitField(iedereen.permissions.bitfield & LEDENRECHTEN.bitfield);
  if (!iedereen.permissions.equals(over)) await iedereen.setPermissions(over, 'Verificatie');
}

/** Tabel met wat een nieuw en een gewoon lid per kanaal echt mag, berekend door Discord-regels. */
export async function rechtenOverzicht(client, guild) {
  const lid = guild.roles.cache.get((await poort(client, guild.id))?.rolId);
  const iedereen = guild.roles.everyone;
  const ping = (role) => (role.permissions.has(P.MentionEveryone) ? 'JA' : 'nee');
  const teken = (rechten, zien, bit) => (zien && rechten.has(bit) ? 'ja' : '-').padEnd(6);
  const regels = [`${'kanaal'.padEnd(14)}nieuw | lid: ziet  typt  foto  praat ping`];
  const kanalen = [...guild.channels.cache.values()].filter((c) => c.parentId && !c.isThread())
    .sort((a, b) => (a.parent.rawPosition - b.parent.rawPosition) || (a.isVoiceBased() - b.isVoiceBased()) || (a.rawPosition - b.rawPosition));
  const dicht = [];
  for (const channel of kanalen) {
    const nieuw = channel.permissionsFor(iedereen);
    const gewoon = channel.permissionsFor(lid ?? iedereen);
    const zien = gewoon.has(P.ViewChannel);
    if (!zien && !nieuw.has(P.ViewChannel)) { dicht.push(channel.name.split('・').at(-1)); continue; }
    regels.push(`${channel.name.split('・').at(-1).slice(0, 13).padEnd(14)}${(nieuw.has(P.ViewChannel) ? 'ziet' : '-').padEnd(6)}|      ${teken(gewoon, zien, P.ViewChannel)}${teken(gewoon, zien, P.SendMessages)}${teken(gewoon, zien && gewoon.has(P.SendMessages), P.AttachFiles)}${channel.isVoiceBased() ? teken(gewoon, zien, P.Speak) : '      '}${gewoon.has(P.MentionEveryone) ? 'JA' : 'nee'}`);
  }
  const rollen = [...guild.roles.cache.values()].filter((r) => !r.managed && r.id !== guild.id && (r.permissions.bitfield & ~(LEDENRECHTEN.bitfield | P.ViewChannel)) !== 0n)
    .map((r) => `${r.name}: ${new PermissionsBitField(r.permissions.bitfield & ~(LEDENRECHTEN.bitfield | P.ViewChannel)).toArray().join(', ')}`);
  return `\`\`\`\n${regels.join('\n')}\n\`\`\`\nAlleen voor het team: ${dicht.join(', ')}\nIedereen pingen: nieuw ${ping(iedereen)}, lid ${lid ? ping(lid) : '?'}\n**Rollen met extra rechten**\n${rollen.join('\n') || 'geen'}`.slice(0, 2000);
}
