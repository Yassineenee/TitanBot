// Telt per dag wat elk staflid doet, voor ,staffstats.
import { logger } from '../utils/logger.js';

const DAGEN = 30;
const SOORTEN = { warn: ['🚨', 'warns'], timeout: ['⏳', 'timeouts'], mute: ['🔇', 'mutes'], kick: ['👢', 'kicks'], ban: ['🔨', 'bans'], purge: ['🧹', 'purges'], ticket: ['🎫', 'tickets'] };
const VAN_ACTIE = { 'User Warned': 'warn', 'Member Timed Out': 'timeout', 'Member Kicked': 'kick', 'Member Banned': 'ban', 'Messages Purged': 'purge' };
const sleutel = (guildId) => `guild:${guildId}:staffstats`;
const dagVan = (tijd) => new Date(tijd).toISOString().slice(0, 10);
let rij = Promise.resolve();

export function telStaff(client, guildId, userId, soort) {
  if (!userId || !SOORTEN[soort] || !client?.db || userId === client.user?.id) return rij;
  rij = rij.then(async () => {
    const data = await client.db.get(sleutel(guildId), null) ?? {};
    const vandaag = (data[dagVan(Date.now())] ??= {});
    const ik = (vandaag[userId] ??= {});
    ik[soort] = (ik[soort] ?? 0) + 1;
    const grens = dagVan(Date.now() - DAGEN * 86_400_000);
    await client.db.set(sleutel(guildId), Object.fromEntries(Object.entries(data).filter(([dag]) => dag > grens)));
  }).catch((error) => logger.warn(`Staffstats tellen mislukt: ${error.message}`));
  return rij;
}

/** event komt uit utils/moderation.js; de uitvoerder staat daar als "naam (id)". */
export const telModeratie = (client, guildId, event) => telStaff(client, guildId, event?.executor?.match(/\((\d{17,20})\)$/)?.[1], VAN_ACTIE[event?.action]);

export async function toonStaffstats(client, guildId) {
  await rij;
  const totaal = {};
  for (const dag of Object.values(await client.db.get(sleutel(guildId), null) ?? {})) {
    for (const [id, telling] of Object.entries(dag)) for (const [soort, n] of Object.entries(telling)) { (totaal[id] ??= {})[soort] = (totaal[id][soort] ?? 0) + n; }
  }
  const som = (t) => Object.values(t).reduce((a, b) => a + b, 0);
  const lijst = Object.entries(totaal).sort((a, b) => som(b[1]) - som(a[1])).slice(0, 15)
    .map(([id, t], i) => `**${i + 1}.** <@${id}> · **${som(t)}**\n-# ${Object.entries(SOORTEN).filter(([s]) => t[s]).map(([s, [emoji, naam]]) => `${emoji} ${t[s]} ${t[s] === 1 ? naam.slice(0, -1) : naam}`).join(' · ')}`);
  return `### 📋 Staff in de laatste ${DAGEN} dagen\n${lijst.join('\n') || 'Er is nog niets geteld.'}`.slice(0, 2000);
}
