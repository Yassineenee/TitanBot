// De vier staffrollen. Elke rol kan alles van de rol eronder, plus wat hier bij staat.
import { ContainerBuilder, MessageFlags, PermissionFlagsBits as P, TextDisplayBuilder } from 'discord.js';
import { telStaff, toonStaffstats } from './staffstats.js';
import { wisSnipes } from './snipe.js';
import { logger } from '../utils/logger.js';

export const STAFF = [
  { sleutel: 'helper', naam: 'Helper', color: 0x2dd4bf, erbij: [P.MuteMembers, P.ManageMessages] },
  { sleutel: 'moderator', naam: 'Moderator', color: 0x3498db, erbij: [P.ModerateMembers] },
  { sleutel: 'senior', naam: 'Senior Mod', color: 0xe67e22, erbij: [P.KickMembers] },
  { sleutel: 'admin', naam: 'Admin', color: 0xe11d48, erbij: [P.BanMembers, P.MentionEveryone] },
];
export const EIGENAAR = STAFF.length + 1;
export const staffRechten = (niveau) => STAFF.slice(0, niveau).flatMap((rol) => rol.erbij);

// Vanaf welk niveau een commando mag. zicht: het recht waaraan Discord ziet wie het /commando in de lijst krijgt.
const COMMANDOS = {
  purge: 1,
  timeout: 2, untimeout: 2, warn: 2, warnings: 2, cases: 2, usernotes: 2,
  kick: 3, ban: 3, dm: 3,
  unban: 4, lock: 4, unlock: 4, say: 4, gcreate: 4, gend: 4, gdelete: 4, greroll: 4,
  massban: EIGENAAR, masskick: EIGENAAR,
};
export const niveauVan = (naam) => COMMANDOS[naam] ?? null;
const ZICHT = [null, P.ManageMessages, P.ModerateMembers, P.KickMembers, P.BanMembers, P.Administrator];

export function zetZicht(command) {
  const niveau = COMMANDOS[command?.data?.name];
  if (niveau) command.data.setDefaultMemberPermissions(ZICHT[niveau]);
}

const dbSleutel = (guildId) => `guild:${guildId}:staff`;
const onthouden = new Map(); // server-id -> { sleutel: rol-id }

export async function staffRollen(client, guildId) {
  if (!onthouden.has(guildId)) onthouden.set(guildId, await client.db?.get(dbSleutel(guildId), null) ?? {});
  return onthouden.get(guildId);
}

export async function bewaarStaff(client, guildId, ids) {
  await client.db.set(dbSleutel(guildId), ids);
  onthouden.set(guildId, ids);
}

/** 0 = geen staff, 1 t/m 4 = de rollen hierboven, 5 = eigenaar of Administrator. */
export async function staffNiveau(client, member) {
  if (!member) return 0;
  if (member.guild.ownerId === member.id || member.permissions.has(P.Administrator)) return EIGENAAR;
  const ids = await staffRollen(client, member.guild.id);
  for (let i = STAFF.length; i > 0; i--) if (member.roles.cache.has(ids[STAFF[i - 1].sleutel])) return i;
  return 0;
}

/** Rol-id's vanaf een niveau. */
export async function staffVanaf(client, guild, niveau) {
  const ids = await staffRollen(client, guild.id);
  return STAFF.slice(niveau - 1).map(({ sleutel }) => ids[sleutel]).filter((id) => guild.roles.cache.has(id));
}

/** true of false als dit commando bij een staffrol hoort, anders null (dan gelden de gewone regels). */
export async function magStaffCommando(client, member, naam) {
  const nodig = COMMANDOS[naam];
  if (!nodig || !Object.keys(await staffRollen(client, member?.guild?.id)).length) return null;
  return await staffNiveau(client, member) >= nodig;
}

// ---- Leden zoeken ----

export async function zoekLid(guild, invoer) {
  const id = invoer.match(/^<@!?(\d{17,20})>$/)?.[1] ?? invoer.match(/^\d{17,20}$/)?.[0];
  if (id) {
    await guild.members.fetch(id).catch(() => null);
    return await guild.client.users.fetch(id).catch(() => null) ? id : null;
  }
  const naam = invoer.replace(/^@/, '').toLowerCase();
  if (naam.length < 2) return null;
  await guild.members.fetch({ query: naam, limit: 10 }).catch(() => null);
  const gevonden = guild.members.cache.filter((m) => [m.user.username, m.user.globalName, m.displayName].some((n) => n?.toLowerCase() === naam));
  return gevonden.size === 1 ? gevonden.first().id : null;
}

/** Leest "@naam rest", of alleen "rest" als het een antwoord op iemands bericht is. */
async function lidEnRest(message, tekst) {
  const begintMetLid = /^(<@!?\d+>|\d{17,20})(\s|$)/.test(tekst);
  if (message.reference?.messageId && !begintMetLid) {
    const bron = await message.fetchReference().catch(() => null);
    const lid = bron && await message.guild.members.fetch(bron.author.id).catch(() => null);
    return [lid, tekst];
  }
  const [eerste = '', ...rest] = tekst.split(/\s+/);
  const id = eerste && await zoekLid(message.guild, eerste);
  return [id ? message.guild.members.cache.get(id) ?? null : null, rest.join(' ')];
}

function teHoog(message, lid) {
  const { guild, member } = message;
  if (lid.id === guild.ownerId || lid.id === guild.client.user.id) return 'Dat kan niet bij deze persoon.';
  if (member.id !== guild.ownerId && member.roles.highest.comparePositionTo(lid.roles.highest) <= 0) return `<@${lid.id}> heeft dezelfde of een hogere rol dan jij.`;
  return null;
}

// ---- Commando's: ,mute ,unmute ,aankondiging ,rol ----

async function dempen(message, client, tekst, aan) {
  const [lid, reden] = await lidEnRest(message, tekst);
  if (!lid) return 'Ik kan die persoon niet vinden. Vermeld iemand met een @.';
  if (lid.id === message.author.id && aan) return 'Je kunt jezelf niet muten.';
  const fout = teHoog(message, lid);
  if (fout && lid.id !== message.author.id) return fout;
  const isTimeout = lid.communicationDisabledUntilTimestamp > Date.now();
  if (!lid.voice?.channelId) {
    if (!aan && isTimeout) return `<@${lid.id}> heeft een timeout. Die haal je weg met \`,untimeout @naam\`, vanaf Moderator.`;
    return `<@${lid.id}> zit nu niet in een spraakkanaal, dus ${aan ? 'muten' : 'unmuten'} kan niet.${aan ? ' Mag iemand ook niet typen? Een Moderator kan `,timeout @naam 10m` doen.' : ''}`;
  }
  if (Boolean(lid.voice.serverMute) === aan) return `<@${lid.id}> is ${aan ? 'al' : 'niet'} gemute.`;
  await lid.voice.setMute(aan, `${message.author.tag}: ${reden || 'geen reden'}`.slice(0, 500));
  if (aan) telStaff(client, message.guild.id, message.author.id, 'mute');
  const { logEvent } = await import('./loggingService.js');
  await logEvent({
    client, guildId: message.guild.id, eventType: 'moderation.mute',
    data: {
      title: aan ? 'Lid gemute in spraakkanaal' : 'Mute opgeheven', userId: lid.id, thumbnail: lid.user.displayAvatarURL?.(),
      lines: [`**Gebruiker:** <@${lid.id}> (${lid.user.tag})`, `**Door:** <@${message.author.id}>`, `**Kanaal:** <#${lid.voice.channelId}>`, ...(reden ? [`**Reden:** ${reden.slice(0, 500)}`] : [])],
    },
  });
  return aan ? `🔇 <@${lid.id}> is gemute in spraakkanalen.${reden ? ` Reden: ${reden.slice(0, 300)}` : ''}` : `🔊 <@${lid.id}> kan weer praten.`;
}

async function aankondiging(message, client, tekst) {
  const { guild } = message;
  const stand = await client.db.get(`guild:${guild.id}:stand`, null);
  const kanaal = guild.channels.cache.get(stand?.kanalen?.mededelingen?.id) ?? guild.channels.cache.find((c) => c.name.endsWith('・mededelingen'));
  if (!kanaal) return 'Het kanaal mededelingen bestaat niet meer.';
  const rolId = (await client.db.get(`guild:${guild.id}:rollenmenu`, {}))?.Aankondigingen;
  const ping = guild.roles.cache.has(rolId) ? rolId : null;
  const stukken = [new TextDisplayBuilder().setContent(tekst.slice(0, 3500)), new TextDisplayBuilder().setContent(`-# Van <@${message.author.id}>${ping ? ` · <@&${ping}>` : ''}`)];
  const bericht = await kanaal.send({
    flags: MessageFlags.IsComponentsV2, components: [new ContainerBuilder().setAccentColor(0x43d17a).addTextDisplayComponents(stukken)],
    allowedMentions: { parse: [], roles: ping ? [ping] : [] },
  });
  return `📣 Geplaatst: ${bericht.url}`;
}

const GEVOELIG = P.Administrator | P.ManageGuild | P.ManageRoles | P.ManageChannels | P.ManageMessages | P.ManageWebhooks | P.ManageNicknames | P.ManageThreads
  | P.KickMembers | P.BanMembers | P.ModerateMembers | P.MuteMembers | P.DeafenMembers | P.MoveMembers | P.MentionEveryone | P.ViewAuditLog;

async function rol(message, client, tekst) {
  const { guild, member } = message;
  const [lid, rest] = await lidEnRest(message, tekst);
  if (!lid) return 'Ik kan die persoon niet vinden. Vermeld iemand met een @.';
  const kaal = (naam) => naam.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const id = rest.match(/^<@&(\d+)>$/)?.[1];
  const doel = guild.roles.cache.get(id) ?? (kaal(rest) ? guild.roles.cache.find((r) => r.id !== guild.id && kaal(r.name) === kaal(rest)) : null);
  if (!doel) return 'Welke rol? Bijvoorbeeld `,rol @naam Pic Perms`.';
  const staff = Object.values(await staffRollen(client, guild.id));
  if (doel.managed || staff.includes(doel.id) || (doel.permissions.bitfield & GEVOELIG) !== 0n) return `**${doel.name}** kan alleen de eigenaar geven, via de serverinstellingen.`;
  if (member.id !== guild.ownerId && member.roles.highest.comparePositionTo(doel) <= 0) return `**${doel.name}** staat boven jouw rol.`;
  if (lid.id !== member.id) { const fout = teHoog(message, lid); if (fout) return fout; }
  const heeft = lid.roles.cache.has(doel.id);
  await lid.roles[heeft ? 'remove' : 'add'](doel, `Door ${message.author.tag}`);
  return heeft ? `➖ <@${lid.id}> heeft **${doel.name}** niet meer.` : `✅ <@${lid.id}> heeft nu **${doel.name}**.`;
}

// ---- ,slowmode ,nick ,move ----

const MAX_SLOWMODE = 6 * 3600;
async function slowmode(message, client, tekst) {
  const m = tekst.match(/^(\d{1,5})\s*(s|sec|m|min|u|uur|h)?$/i);
  const uit = /^(uit|off|0)$/i.test(tekst);
  if (!m && !uit) return 'Hoe lang? Bijvoorbeeld `,slowmode 10s`, `,slowmode 5m` of `,slowmode uit`.';
  const seconden = uit ? 0 : Number(m[1]) * { s: 1, m: 60, u: 3600, h: 3600 }[(m[2] ?? 's')[0].toLowerCase()];
  if (seconden > MAX_SLOWMODE) return 'Maximaal 6 uur.';
  await message.channel.setRateLimitPerUser(seconden, `Door ${message.author.tag}`);
  const noem = seconden % 3600 === 0 ? `${seconden / 3600} uur` : seconden % 60 === 0 ? `${seconden / 60} ${seconden === 60 ? 'minuut' : 'minuten'}` : `${seconden} seconden`;
  return seconden ? `🐌 Iedereen kan hier nu één bericht per ${noem} sturen. Uitzetten: \`,slowmode uit\`.` : '🐇 Slowmode staat uit.';
}

async function nick(message, client, tekst) {
  const [lid, naam] = await lidEnRest(message, tekst);
  if (!lid) return 'Ik kan die persoon niet vinden. Vermeld iemand met een @.';
  if (lid.id !== message.author.id) { const fout = teHoog(message, lid); if (fout) return fout; }
  if (!lid.manageable) return `De naam van <@${lid.id}> kan ik niet aanpassen, want die staat boven mij.`;
  if (!naam) return 'Welke naam? Bijvoorbeeld `,nick @naam Sam`. Met `,nick @naam reset` krijgt iemand zijn eigen naam terug.';
  if (naam.length > 32) return 'Een bijnaam mag hoogstens 32 tekens zijn.';
  const terug = /^reset$/i.test(naam);
  await lid.setNickname(terug ? null : naam, `Door ${message.author.tag}`);
  return terug ? `✏️ <@${lid.id}> heeft zijn eigen naam terug.` : `✏️ <@${lid.id}> heet nu **${naam.replace(/[*_\`~|\\]/g, '')}**.`;
}

async function move(message, client, tekst) {
  const kanaal = message.member.voice?.channel;
  if (!kanaal) return 'Ga eerst zelf in een spraakkanaal zitten. Dan haal ik diegene naar jou toe.';
  const [lid] = await lidEnRest(message, tekst);
  if (!lid) return 'Ik kan die persoon niet vinden. Vermeld iemand met een @.';
  if (lid.id !== message.author.id) { const fout = teHoog(message, lid); if (fout) return fout; }
  if (!lid.voice?.channelId) return `<@${lid.id}> zit nu niet in een spraakkanaal.`;
  if (lid.voice.channelId === kanaal.id) return `<@${lid.id}> zit al bij je.`;
  await lid.voice.setChannel(kanaal, `Door ${message.author.tag}`);
  return `📞 <@${lid.id}> zit nu in <#${kanaal.id}>.`;
}

export const STAFF_COMMANDOS = {
  nick: { niveau: 2, voer: nick, gebruik: ['nick @naam nieuwe naam', 'nick @naam reset'], voorbeeld: 'nick @Sam Sammie', tekst: 'Past de bijnaam van iemand aan.' },
  move: { niveau: 2, voer: move, gebruik: ['move @naam'], voorbeeld: 'move @Sam', tekst: 'Haalt iemand naar het spraakkanaal waar jij in zit.' },
  slowmode: { niveau: 3, voer: slowmode, gebruik: ['slowmode tijd', 'slowmode uit'], voorbeeld: 'slowmode 10s', tekst: 'Leden kunnen dan maar één bericht per zoveel tijd sturen in dit kanaal.' },
  staffstats: { niveau: 4, zonder: true, voer: (message, client) => toonStaffstats(client, message.guild.id), gebruik: ['staffstats'], tekst: 'Wat elk staflid in 30 dagen heeft gedaan: warns, timeouts, mutes, kicks, bans, purges en tickets.' },
  mute: {
    niveau: 1, voer: (m, c, t) => dempen(m, c, t, true), gebruik: ['mute @naam [reden]'], voorbeeld: 'mute @Sam schreeuwen',
    tekst: 'Zet iemands microfoon uit in spraakkanalen. Typen kan diegene nog wel.\nMet `,unmute @naam` haal je het weg.',
  },
  unmute: { niveau: 1, voer: (m, c, t) => dempen(m, c, t, false), gebruik: ['unmute @naam'], voorbeeld: 'unmute @Sam', tekst: 'Laat iemand weer praten in spraakkanalen.' },
  clearsnipe: {
    niveau: 1, zonder: true, gebruik: ['cs'], tekst: 'Wist wat `,s` en `,es` in dit kanaal laten zien. `,clearsnipe` werkt ook.',
    voer: async (message) => (wisSnipes(message.channelId) ? '🧹 Gewist. `,s` laat hier niets meer zien.' : 'Er was hier niets om te wissen.'),
  },
  aankondiging: {
    niveau: 4, voer: aankondiging, gebruik: ['aankondiging tekst'], voorbeeld: 'aankondiging Vanavond om 20:00 een event!',
    tekst: 'Plaatst je bericht in mededelingen en pingt iedereen met de rol Aankondigingen. Je kunt daar ook gewoon zelf typen.',
  },
  rol: {
    niveau: 4, voer: rol, gebruik: ['rol @naam rolnaam'], voorbeeld: 'rol @Sam Pic Perms',
    tekst: 'Geeft iemand een rol, of haalt hem weg als diegene hem al heeft. Staffrollen kun je hiermee niet geven.',
  },
};
export const STAFF_ALIAS = { slow: 'slowmode', bijnaam: 'nick', haal: 'move', dempen: 'mute', announce: 'aankondiging', announcement: 'aankondiging', role: 'rol', cs: 'clearsnipe' };

export async function voerStaffCommando(message, client, naam, tekst) {
  try {
    return await STAFF_COMMANDOS[naam].voer(message, client, tekst);
  } catch (error) {
    logger.error(`,${naam} mislukt:`, error);
    return 'Dat is niet gelukt. Misschien staat mijn rol te laag of mis ik een recht.';
  }
}
