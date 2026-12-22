// Elk soort log in een eigen kanaal, plus logs voor dingen die buiten de botcommando's om gebeuren.
import { AuditLogEvent, PermissionFlagsBits as P } from 'discord.js';
import { logger } from '../utils/logger.js';

/** soorten: een heel soort ("message.*") of één gebeurtenis ("moderation.ban"). De rest komt in bot-logs. */
export const LOGKANALEN = [
  { emoji: '📥', naam: 'join-leave', topic: 'Wie er binnenkomt, verifieert en weggaat.', soorten: ['member.join', 'member.leave', 'member.verified'] },
  { emoji: '🔨', naam: 'ban-logs', topic: 'Bans en opgeheven bans.', soorten: ['moderation.ban', 'moderation.unban'] },
  { emoji: '👢', naam: 'kick-logs', topic: 'Leden die uit de server zijn gezet.', soorten: ['moderation.kick'] },
  { emoji: '🚨', naam: 'warn-logs', topic: 'Waarschuwingen en reports.', soorten: ['moderation.warn', 'report.*'] },
  { emoji: '🔇', naam: 'mute-logs', topic: 'Time-outs en opgeheven time-outs.', soorten: ['moderation.mute', 'moderation.timeout', 'moderation.untimeout'] },
  { emoji: '📝', naam: 'bericht-logs', topic: 'Verwijderde en bewerkte berichten.', soorten: ['message.*', 'moderation.purge'] },
  { emoji: '🎭', naam: 'rol-logs', topic: 'Rollen en bijnamen die veranderen.', soorten: ['role.*', 'reactionrole.*', 'member.roles', 'member.namechange'] },
  { emoji: '📞', naam: 'voice-logs', topic: 'Wie er in en uit spraakkanalen gaat.', soorten: ['voice.*'] },
  { emoji: '📂', naam: 'ticket-logs', topic: 'Geopende en gesloten tickets.', soorten: ['ticket.*'] },
];

const sleutel = (guildId) => `guild:${guildId}:logkanalen`;

export async function bewaarLogkanalen(client, guildId, kanalen) {
  const routes = {};
  for (const { naam, soorten } of LOGKANALEN) if (kanalen[naam]) for (const soort of soorten) routes[soort] = kanalen[naam].id;
  await client.db.set(sleutel(guildId), routes);
}

/** Het eigen kanaal voor deze gebeurtenis, of null als bot-logs hem krijgt. */
export async function logkanaalVoor(client, guild, eventType) {
  const routes = await client.db?.get(sleutel(guild.id), null);
  const id = routes?.[eventType] ?? routes?.[`${eventType.split('.')[0]}.*`];
  return id && guild.channels.cache.has(id) ? id : null;
}

// De bot logt zijn eigen commando's al. Hiermee komt dezelfde ban er niet nog een keer in.
const net = new Map();
export function onthoud(guildId, eventType, userId) {
  if (!userId) return;
  const key = `${guildId}:${eventType}:${userId}`;
  net.set(key, Date.now());
  setTimeout(() => net.delete(key), 15_000).unref();
}

const wacht = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Zoekt in het auditlogboek wie het deed. Kan alleen als de bot dat logboek mag zien. */
async function zoekDader(guild, type, userId) {
  if (!guild.members.me?.permissions.has(P.ViewAuditLog)) return null;
  const logs = await guild.fetchAuditLogs({ type, limit: 5 }).catch(() => null);
  return logs?.entries.find((entry) => entry.targetId === userId && Date.now() - entry.createdTimestamp < 20_000) ?? null;
}

async function schrijf(guild, eventType, user, title, extra = []) {
  const { logEvent } = await import('./loggingService.js');
  await logEvent({
    client: guild.client, guildId: guild.id, eventType,
    data: {
      title, userId: user.id, thumbnail: user.displayAvatarURL?.(),
      lines: [`**Gebruiker:** <@${user.id}> (${user.tag ?? user.username})`, `**ID:** \`${user.id}\``, ...extra.filter(Boolean)],
    },
  });
}

const doorRegels = (entry) => (entry ? [`**Door:** <@${entry.executorId}>`, entry.reason && `**Reden:** ${entry.reason.slice(0, 500)}`] : []);

/** Bans, unbans en time-outs die met de hand in Discord zijn gedaan. */
export async function logModeratie(guild, eventType, user, auditType, title, extra = []) {
  try {
    await wacht(3000);
    if (net.has(`${guild.id}:${eventType}:${user.id}`)) return;
    await schrijf(guild, eventType, user, title, [...extra, ...doorRegels(await zoekDader(guild, auditType, user.id))]);
  } catch (error) {
    logger.warn(`Moderatielog mislukt: ${error.message}`);
  }
}

/** Een kick ziet er voor de bot uit als weggaan; alleen het auditlogboek kent het verschil. */
export async function logKick(member) {
  try {
    await wacht(3000);
    if (net.has(`${member.guild.id}:moderation.kick:${member.id}`)) return;
    const entry = await zoekDader(member.guild, AuditLogEvent.MemberKick, member.id);
    if (entry) await schrijf(member.guild, 'moderation.kick', member.user, 'Lid gekickt', doorRegels(entry));
  } catch (error) {
    logger.warn(`Kicklog mislukt: ${error.message}`);
  }
}

export async function logLidWijziging(oud, nieuw) {
  if (oud.partial) return;
  const { guild, user } = nieuw;
  const tot = nieuw.communicationDisabledUntilTimestamp ?? 0;
  const was = oud.communicationDisabledUntilTimestamp ?? 0;
  if (tot !== was) {
    if (tot > Date.now()) logModeratie(guild, 'moderation.timeout', user, AuditLogEvent.MemberUpdate, 'Time-out gegeven', [`**Tot:** <t:${Math.floor(tot / 1000)}:f>`]);
    else if (was > Date.now()) logModeratie(guild, 'moderation.untimeout', user, AuditLogEvent.MemberUpdate, 'Time-out opgeheven');
  }
  const noem = (rollen) => rollen.map((role) => `<@&${role.id}>`).join(', ');
  const erbij = [...nieuw.roles.cache.values()].filter((role) => !oud.roles.cache.has(role.id));
  const eraf = [...oud.roles.cache.values()].filter((role) => !nieuw.roles.cache.has(role.id));
  if (erbij.length || eraf.length) {
    await schrijf(guild, 'member.roles', user, 'Rollen van lid gewijzigd', [erbij.length && `**Erbij:** ${noem(erbij)}`, eraf.length && `**Eraf:** ${noem(eraf)}`]);
  }
}

export async function logSpraak(oud, nieuw) {
  // Een mute via rechtsklik. De bot logt zijn eigen ,mute al.
  if (oud.channelId && nieuw.channelId && oud.serverMute !== nieuw.serverMute) {
    logModeratie(nieuw.guild, 'moderation.mute', nieuw.member.user, AuditLogEvent.MemberUpdate, nieuw.serverMute ? 'Lid gemute in spraakkanaal' : 'Mute opgeheven');
  }
  if (oud.channelId === nieuw.channelId) return;
  const { guild, member } = nieuw;
  const naam = (state) => `<#${state.channelId}> (${state.channel?.name ?? 'verwijderd'})`;
  if (!oud.channelId) await schrijf(guild, 'voice.join', member.user, 'In spraakkanaal', [`**Kanaal:** ${naam(nieuw)}`]);
  else if (!nieuw.channelId) await schrijf(guild, 'voice.leave', member.user, 'Uit spraakkanaal', [`**Kanaal:** ${naam(oud)}`]);
  else await schrijf(guild, 'voice.move', member.user, 'Van spraakkanaal gewisseld', [`**Van:** ${naam(oud)}`, `**Naar:** ${naam(nieuw)}`]);
}

export const logGeverifieerd = (member) => schrijf(member.guild, 'member.verified', member.user, 'Lid geverifieerd');
