// Boosts: een bedankje in "boosts" en een eigen rol voor boosters.
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, LabelBuilder, MessageFlags, MessageType, ModalBuilder,
  PermissionFlagsBits as P, SectionBuilder, SeparatorBuilder, SystemChannelFlagsBitField, TextDisplayBuilder,
  TextInputBuilder, TextInputStyle, ThumbnailBuilder,
} from 'discord.js';
import { getGuildConfig } from './config/guildConfig.js';
import { ordenRollen } from './panelen.js';
import { kanGlimmen, kleurenVoor } from './rolstijl.js';
import { logger } from '../utils/logger.js';

const ROZE = 0xff73fa;
const BOOST_BERICHTEN = [MessageType.GuildBoost, MessageType.GuildBoostTier1, MessageType.GuildBoostTier2, MessageType.GuildBoostTier3];
const VERBODEN = /admin|moderator|helper|seniormod|beheer|eigenaar|owner|staff/;
const telSleutel = (guildId) => `guild:${guildId}:boosts`;
const rolSleutel = (guildId) => `guild:${guildId}:boostrollen`;
const kaal = (naam) => naam.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export function boostBericht(member, aantalKeer) {
  const { guild } = member;
  return {
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { users: [member.id] },
    components: [new ContainerBuilder().setAccentColor(ROZE)
      .addSectionComponents(new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(
          `### Dankjewel, <@${member.id}>! 🚀\n-# Boost ${guild.premiumSubscriptionCount || 1} · Level ${guild.premiumTier} · ${aantalKeer}× geboost`,
        ))
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(member.displayAvatarURL({ extension: 'png', size: 256 }))))
      .addSeparatorComponents(new SeparatorBuilder())
      .addActionRowComponents(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('eigenrol').setLabel('Eigen rol maken').setEmoji('💎').setStyle(ButtonStyle.Secondary),
      ))],
  };
}

const boostKanaal = (guild) => guild.channels.cache.find((c) => c.isTextBased() && c.name.endsWith('・boosts'));

// Een voor een, zodat boosts vlak na elkaar allemaal meetellen.
let rij = Promise.resolve();
function bedank(client, member, keer) {
  const taak = rij.then(() => plaatsBedankje(client, member, keer));
  rij = taak.catch(() => {});
  return taak;
}

async function plaatsBedankje(client, member, keer) {
  const channel = boostKanaal(member.guild);
  if (!channel) return false;
  const tellers = await client.db.get(telSleutel(member.guild.id), {}) ?? {};
  tellers[member.id] = (tellers[member.id] ?? 0) + keer;
  await client.db.set(telSleutel(member.guild.id), tellers);
  await channel.send(boostBericht(member, tellers[member.id]));
  return true;
}

const opgeruimd = new Set();
/** Boostmeldingen die de bot zelf weghaalt, horen niet in de logs. */
export const isOpgeruimdeBoost = (id) => opgeruimd.delete(id);

async function haalMeldingWeg(message) {
  if (message.channelId === boostKanaal(message.guild)?.id) return;
  opgeruimd.add(message.id);
  await message.delete().catch((error) => {
    opgeruimd.delete(message.id);
    logger.warn(`Boostmelding weghalen mislukt: ${error.message}`);
  });
}

/** Discord meldt elke boost met een systeembericht. Geeft true terug als dit zo'n bericht was. */
export async function behandelBoost(message, client) {
  if (!BOOST_BERICHTEN.includes(message.type)) return false;
  try {
    const keer = Math.max(1, Number.parseInt(message.content, 10) || 1);
    await new Promise((resolve) => { setTimeout(resolve, 2000); }); // het totaal van de server loopt iets achter
    const gelukt = await bedank(client, message.member ?? await message.guild.members.fetch(message.author.id), keer);
    if (gelukt) await haalMeldingWeg(message); // staat het bedankje er niet, dan blijft de melding van Discord staan
  } catch (error) {
    logger.error('Boostbericht mislukt:', error);
  }
  return true;
}

async function ruimOp(client, guild, userId) {
  const tellers = await client.db.get(telSleutel(guild.id), {}) ?? {};
  const rollen = await client.db.get(rolSleutel(guild.id), {}) ?? {};
  if (!(userId in tellers) && !(userId in rollen)) return;
  await guild.roles.cache.get(rollen[userId])?.delete('Boost gestopt').catch((e) => logger.warn(`Boostrol verwijderen mislukt: ${e.message}`));
  delete tellers[userId];
  delete rollen[userId];
  await client.db.set(telSleutel(guild.id), tellers);
  await client.db.set(rolSleutel(guild.id), rollen);
}

export async function boostGewijzigd(oud, nieuw) {
  try {
    if (oud.partial || Boolean(oud.premiumSince) === Boolean(nieuw.premiumSince)) return;
    if (!nieuw.premiumSince) return void await ruimOp(nieuw.client, nieuw.guild, nieuw.id);
    // Alleen als Discord zelf geen boostberichten plaatst; anders regelt behandelBoost het.
    const { systemChannel, systemChannelFlags } = nieuw.guild;
    if (!systemChannel || systemChannelFlags.has(SystemChannelFlagsBitField.Flags.SuppressPremiumSubscriptions)) await bedank(nieuw.client, nieuw, 1);
  } catch (error) {
    logger.error('Boostwijziging verwerken mislukt:', error);
  }
}

export const boosterWeg = (member) => ruimOp(member.client, member.guild, member.id)
  .catch((error) => logger.error('Boostrol opruimen mislukt:', error));

const magEigenRol = (member) => Boolean(member.premiumSince) || member.permissions.has(P.ManageRoles);

export async function openEigenRol(interaction, client) {
  if (!magEigenRol(interaction.member)) {
    return void await interaction.reply({ content: 'Een eigen rol is er alleen voor boosters. Boost de server om er een te maken! 🚀', flags: MessageFlags.Ephemeral });
  }
  const rollen = await client.db.get(rolSleutel(interaction.guildId), {}) ?? {};
  const role = interaction.guild.roles.cache.get(rollen[interaction.user.id]);
  const veld = (id, label, uitleg, max, waarde, nodig = true) => {
    const input = new TextInputBuilder().setCustomId(id).setStyle(TextInputStyle.Short).setRequired(nodig).setMaxLength(max);
    if (waarde) input.setValue(waarde);
    return new LabelBuilder().setLabel(label).setDescription(uitleg).setTextInputComponent(input);
  };
  await interaction.showModal(new ModalBuilder().setCustomId('eigenrol_modal').setTitle('Jouw eigen rol').addLabelComponents(
    veld('naam', 'Naam van je rol', 'Maximaal 32 tekens', 32, role?.name),
    veld('kleur', 'Kleur', 'Een kleurcode, bijvoorbeeld #ff73fa', 7, role?.hexColor ?? '#ff73fa'),
    ...(kanGlimmen(interaction.guild) ? [veld('kleur2', 'Tweede kleur', 'Mag leeg. Met een tweede kleur krijgt je naam een verloop.', 7, role?.colors?.secondaryColor ? `#${role.colors.secondaryColor.toString(16).padStart(6, '0')}` : null, false)] : []),
  ));
}

export async function bewaarEigenRol(interaction, client) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const zeg = (content) => interaction.editReply({ content, allowedMentions: { parse: [] } });
  try {
    const { guild, member } = interaction;
    if (!magEigenRol(member)) return void await zeg('Een eigen rol is er alleen voor boosters.');
    const naam = interaction.fields.getTextInputValue('naam').replace(/\s+/g, ' ').trim();
    const code = (waarde) => waarde.trim().match(/^#?([0-9a-f]{6})$/i)?.[1];
    const kleur = code(interaction.fields.getTextInputValue('kleur'));
    const invoer2 = interaction.fields.fields.has('kleur2') ? interaction.fields.getTextInputValue('kleur2').trim() : '';
    const kleur2 = code(invoer2);
    if (!kleur || (invoer2 && !kleur2)) return void await zeg('Die kleurcode klopt niet. Gebruik bijvoorbeeld `#ff73fa`.');
    const rollen = await client.db.get(rolSleutel(guild.id), {}) ?? {};
    let role = guild.roles.cache.get(rollen[member.id]);
    const bezet = guild.roles.cache.some((r) => r.id !== role?.id && kaal(r.name) === kaal(naam));
    if (!kaal(naam) || bezet || VERBODEN.test(kaal(naam))) return void await zeg('Die naam kan niet. Kies een andere.');

    const gegevens = { name: naam, colors: kleurenVoor(guild, [kleur, ...(kleur2 ? [kleur2] : [])].map((k) => Number.parseInt(k, 16))), reason: `Eigen rol van ${interaction.user.tag}` };
    if (role) await role.edit(gegevens);
    else {
      role = await guild.roles.create({ ...gegevens, permissions: [] });
      rollen[member.id] = role.id;
      await client.db.set(rolSleutel(guild.id), rollen);
      const modRol = guild.roles.cache.get((await getGuildConfig(client, guild.id))?.modRole);
      await ordenRollen(client, guild, modRol ?? guild.members.me.roles.highest, Object.values(rollen))
        .catch((error) => logger.warn(`Eigen rol op zijn plek zetten mislukt: ${error.message}`));
    }
    await member.roles.add(role, 'Eigen rol voor booster');
    await zeg(`💎 Je rol <@&${role.id}> is klaar. Stopt je boost, dan verdwijnt hij weer.`);
  } catch (error) {
    logger.error('Eigen rol maken mislukt:', error);
    await zeg('Dat is niet gelukt. Vraag het team om hulp.');
  }
}

export const eigenRolIds = async (client, guildId) => Object.values(await client.db.get(rolSleutel(guildId), {}) ?? {});
