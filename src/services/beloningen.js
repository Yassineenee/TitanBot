// Automatische straffen en beloningen: warns, XP in spraak, de weekwinnaars en uitnodigingen.
import { ModerationService } from './moderation/moderationService.js';
import { WarningService } from './moderation/warningService.js';
import { addXp } from './leveling/xpSystem.js';
import { besteVanWeek, duur } from './activiteit.js';
import { geldigeUitnodigingen } from './uitnodigingen.js';
import { logger } from '../utils/logger.js';

// ---- Straffen bij warns ----

export const TIMEOUT_BIJ = 3;
export const KICK_BIJ = 5;

/** Na een warn: 3 is een timeout van een uur, 5 of meer is een kick. Geeft een regel voor in het antwoord terug. */
export async function strafNaWarn(guild, member) {
  const aantal = await WarningService.getWarningCount(guild.id, member.id);
  const straf = { guild, member, moderator: guild.members.me };
  try {
    if (aantal >= KICK_BIJ) {
      await ModerationService.kickUser({ ...straf, reason: `Automatisch: ${aantal} waarschuwingen` });
      return `👢 Dat zijn ${aantal} waarschuwingen, dus ik heb dit lid gekickt.`;
    }
    if (aantal === TIMEOUT_BIJ) {
      await ModerationService.timeoutUser({ ...straf, durationMs: 60 * 60_000, reason: `Automatisch: ${aantal} waarschuwingen` });
      return `⏳ Dat zijn ${aantal} waarschuwingen, dus dit lid heeft een timeout van 1 uur.`;
    }
    const over = (aantal < TIMEOUT_BIJ ? TIMEOUT_BIJ : KICK_BIJ) - aantal;
    return `-# Nog ${over} en er volgt automatisch ${aantal < TIMEOUT_BIJ ? 'een timeout van 1 uur' : 'een kick'}.`;
  } catch (error) {
    logger.warn(`Automatische straf mislukt: ${error.message}`);
    return '⚠️ De automatische straf is niet gelukt. Doe het zelf even.';
  }
}

// ---- XP in spraak ----

const XP_PER_BEURT = 25; // elke 5 minuten

export async function geefSpraakXp(client) {
  for (const guild of client.guilds.cache.values()) {
    const perKanaal = new Map();
    for (const stand of guild.voiceStates.cache.values()) {
      if (!stand.channelId || stand.channelId === guild.afkChannelId || !stand.member || stand.member.user.bot || stand.deaf) continue;
      if (!perKanaal.has(stand.channelId)) perKanaal.set(stand.channelId, []);
      perKanaal.get(stand.channelId).push(stand.member);
    }
    // Alleen in een kanaal zitten telt niet, anders kan iedereen slapend levelen.
    for (const leden of perKanaal.values()) {
      if (leden.length < 2) continue;
      for (const member of leden) await addXp(client, guild, member, XP_PER_BEURT).catch((error) => logger.warn(`Spraak-XP mislukt: ${error.message}`));
    }
  }
}

// ---- Weekwinnaars ----

const MIN_BERICHTEN = 20;
const MIN_SPRAAK = 60 * 60;
const chatVan = (guild) => guild.channels.cache.find((c) => c.isTextBased?.() && c.name.endsWith('・chat'));

/** Datum van de laatste maandag 18:00 in Nederland die al is geweest. */
export function laatsteUitslag(nu = Date.now()) {
  const deel = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(nu).map((p) => [p.type, p.value]));
  const dag = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(deel.weekday);
  const terug = dag === 0 && Number(deel.hour) < 18 ? 7 : dag;
  return new Date(Date.UTC(Number(deel.year), Number(deel.month) - 1, Number(deel.day) - terug)).toISOString().slice(0, 10);
}

export async function kiesWeekwinnaars(client) {
  for (const guild of client.guilds.cache.values()) {
    try {
      const rol = guild.roles.cache.get((await client.db.get(`guild:${guild.id}:stand`, null))?.rollen?.week);
      if (!rol) continue;
      const sleutel = `guild:${guild.id}:weekwinnaar`;
      const week = laatsteUitslag();
      const vorige = await client.db.get(sleutel, null);
      if (vorige?.week === week) continue;
      if (!vorige) { await client.db.set(sleutel, { week }); continue; } // net aangezet: de eerste uitslag is de volgende maandag
      const { typt, praat } = await besteVanWeek(client, guild, week);
      const typer = typt && typt[1] >= MIN_BERICHTEN ? typt : null;
      const prater = praat && praat[1] >= MIN_SPRAAK ? praat : null;
      await client.db.set(sleutel, { week, typer: typer?.[0] ?? null, prater: prater?.[0] ?? null });
      const nieuw = new Set([typer?.[0], prater?.[0]].filter(Boolean));
      for (const member of rol.members.values()) if (!nieuw.has(member.id)) await member.roles.remove(rol, 'Nieuwe week').catch(() => {});
      for (const id of nieuw) await guild.members.cache.get(id)?.roles.add(rol, 'Meest actief deze week').catch(() => {});
      if (!nieuw.size) continue;
      const regels = ['### 🏆 De meest actieve leden van de week'];
      if (typer) regels.push(`💬 <@${typer[0]}> met **${typer[1].toLocaleString('nl-NL')}** berichten`);
      if (prater) regels.push(`🔊 <@${prater[0]}> met **${duur(prater[1])}** in spraak`);
      regels.push(`Ze hebben een week lang de rol **${rol.name}**.`);
      await chatVan(guild)?.send({ content: regels.join('\n'), allowedMentions: { users: [...nieuw] } });
    } catch (error) {
      logger.warn(`Weekwinnaar kiezen mislukt: ${error.message}`);
    }
  }
}

// ---- Uitnodigingen ----

export const UITNODIGINGEN_VOOR_VIP = 5;

/** Na elke verificatie: heeft degene die dit lid uitnodigde er genoeg, dan krijgt die VIP. */
export async function beloonUitnodiger(member) {
  const { guild, client } = member;
  try {
    const { door, aantal, beloond } = await geldigeUitnodigingen(client, guild, member.id);
    if (!door || beloond || aantal < UITNODIGINGEN_VOOR_VIP) return;
    const rol = guild.roles.cache.get((await client.db.get(`guild:${guild.id}:stand`, null))?.rollen?.vip);
    const uitnodiger = guild.members.cache.get(door);
    if (!rol || !uitnodiger) return;
    if (!uitnodiger.roles.cache.has(rol.id)) {
      await uitnodiger.roles.add(rol, `${aantal} uitnodigingen`);
      await chatVan(guild)?.send({ content: `🎉 <@${door}> heeft **${aantal} mensen** uitgenodigd en krijgt **${rol.name}**!`, allowedMentions: { users: [door] } });
    }
    await (await import('./uitnodigingen.js')).zetBeloond(client, guild, door);
  } catch (error) {
    logger.warn(`Uitnodiging belonen mislukt: ${error.message}`);
  }
}
