// Anti-raid: komen er ineens veel accounts binnen, dan gaat de verificatie tijdelijk dicht en krijgt het team een melding.
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, PermissionFlagsBits as P, TextDisplayBuilder } from 'discord.js';
import { getGuildConfig } from './config/guildConfig.js';
import { logkanaalVoor } from './logkanalen.js';
import { staffVanaf } from './staff.js';
import { logger } from '../utils/logger.js';

const AANTAL = 8; // zoveel nieuwe accounts...
const VENSTER = 60_000; // ...binnen een minuut
const DICHT = 15 * 60_000; // zo lang blijft de verificatie dicht
const ROOD = 0xed4245;

const binnen = new Map(); // server-id -> tijdstippen van binnenkomst
const sleutel = (guildId) => `guild:${guildId}:raid`;

/** Tijdstip tot wanneer de verificatie dicht is, of null als hij open is. */
export async function dichtTot(client, guildId) {
  const tot = (await client.db.get(sleutel(guildId), null))?.tot;
  return tot > Date.now() ? tot : null;
}

async function meld(client, guild, tekst, metKnop, ping) {
  const config = await getGuildConfig(client, guild.id);
  const id = await logkanaalVoor(client, guild, 'member.join') ?? config.logging?.channels?.audit;
  const channel = guild.channels.cache.get(id);
  if (!channel) return void logger.warn('Anti-raid: geen kanaal voor de melding');
  const rollen = ping ? await staffVanaf(client, guild, 3) : [];
  const container = new ContainerBuilder().setAccentColor(ROOD).addTextDisplayComponents(new TextDisplayBuilder().setContent(`${tekst}${rollen.length ? `\n${rollen.map((r) => `<@&${r}>`).join(' ')}` : ''}`));
  if (metKnop) {
    container.addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('raidopen').setLabel('Verificatie weer openen').setEmoji('🔓').setStyle(ButtonStyle.Secondary),
    ));
  }
  await channel.send({ flags: MessageFlags.IsComponentsV2, components: [container], allowedMentions: { roles: rollen } });
}

export async function sluit(client, guild, reden, ping = true) {
  const was = await dichtTot(client, guild.id);
  const tot = Date.now() + DICHT;
  await client.db.set(sleutel(guild.id), { tot });
  if (!was) await meld(client, guild, `### 🚨 Verificatie gesloten\n${reden}\nNieuwe mensen komen er niet door tot <t:${Math.floor(tot / 1000)}:t>, of tot jullie hem openen.`, true, ping);
}

export async function open(client, guild) {
  const was = await dichtTot(client, guild.id);
  await client.db.set(sleutel(guild.id), { tot: 0 });
  binnen.delete(guild.id);
  return Boolean(was);
}

/** Telt binnenkomers. Blijven ze komen, dan schuift het openen steeds op. */
export async function telBinnenkomst(member) {
  if (member.user.bot) return;
  try {
    const nu = Date.now();
    const recent = [...(binnen.get(member.guild.id) ?? []), nu].filter((tijd) => nu - tijd < VENSTER);
    binnen.set(member.guild.id, recent);
    if (recent.length >= AANTAL) await sluit(member.client, member.guild, `Er kwamen **${recent.length} accounts** binnen in een minuut. Dat lijkt op een raid.`);
  } catch (error) {
    logger.error('Anti-raid mislukt:', error);
  }
}

const magBedienen = (member) => Boolean(member?.permissions.has(P.KickMembers));

export async function knopOpen(interaction, client) {
  if (!magBedienen(interaction.member)) return void await interaction.reply({ content: 'Alleen het team kan dit.', flags: MessageFlags.Ephemeral });
  const was = await open(client, interaction.guild);
  await interaction.reply({ content: was ? `🔓 <@${interaction.user.id}> heeft de verificatie weer geopend.` : 'De verificatie was al open.', allowedMentions: { parse: [] } });
}

/** ,raid aan en ,raid uit, voor het team. Geeft true terug als het bericht is afgehandeld. */
export async function behandelRaidCommando(message, client) {
  const stand = message.content.trim().toLowerCase().match(/^,raid (aan|uit)$/)?.[1];
  if (!stand || !magBedienen(message.member)) return false;
  if (stand === 'aan') await sluit(client, message.guild, `<@${message.author.id}> heeft hem met de hand gesloten.`, false);
  else await open(client, message.guild);
  await message.reply({ content: stand === 'aan' ? '🔒 De verificatie is 15 minuten dicht. Met `,raid uit` gaat hij eerder open.' : '🔓 De verificatie is open.', allowedMentions: { parse: [], repliedUser: false } });
  return true;
}
