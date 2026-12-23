// Alle commando's ook met een komma: ,warn @naam reden. Zonder (goede) invoer volgt uitleg in plaats van een actie.
import { EmbedBuilder, PermissionFlagsBits } from 'discord.js';
import { commandAliases, resolveSubcommandAlias } from '../config/commands/commandAliases.js';
import { getPrefixRestriction } from '../config/commands/prefixRestrictions.js';
import { getCommandDefaultPermissions, memberMeetsCommandPermissions } from '../utils/permissionGuard.js';
import { supportsPrefixExecution } from '../utils/messageAdapter.js';
import { isCommandEnabled } from './commandAccessService.js';
import { HULP } from './eigenKanaal.js';
import { EIGENAAR, magStaffCommando, niveauVan, STAFF, staffRollen, STAFF_ALIAS, STAFF_COMMANDOS, staffNiveau, voerStaffCommando, zoekLid } from './staff.js';
import { LEDEN_ALIAS, LEDEN_COMMANDOS, voerLedenCommando } from './ledenCommandos.js';
import { vertaalCommando } from '../nl.js';
import { logger } from '../utils/logger.js';

const KLEUR = 0x22c55e;
const NL_NAMEN = {
  waarschuw: 'warn', verban: 'ban', wis: 'purge', saldo: 'balance', dagelijks: 'daily', weer: 'weather', slot: 'lock', giveaway: 'gcreate',
};
const SNEL_MUZIEK = new Set(['leave', 'pause', 'resume', 'skip', 'stop', 'volume']);
// Het antwoord hiervan is privé en hoort dus niet in een openbaar kanaal.
const ALLEEN_SLASH = new Set(['generatepassword', 'usernotes', 'report']);
const WIS_EIGEN_BERICHT = new Set(['purge', 'say', 'dm']);
const MAX_TIMEOUT = 28 * 24 * 60; // minuten, grens van Discord

const OPTIE_NAMEN = {
  target: '@naam', user: '@naam', opponent: '@naam', users: '@naam1 @naam2', reason: 'reden', amount: 'aantal', duration: 'tijd',
  message: 'tekst', channel: '#kanaal', role: '@rol', prize: 'prijs', winners: 'winnaars', messageid: 'bericht-id', level: 'level',
  levels: 'aantal', city: 'plaats', expression: 'som', timezone: 'tijdzone', number: 'nummer', task: 'taak', query: 'zoekterm',
  word: 'woord', term: 'term', month: 'maand', day: 'dag', type: 'soort', notation: 'dobbelstenen', color: 'kleur', url: 'link',
  custom: 'naam', name: 'naam', list_id: 'lijst-id', option1: 'keuze 1', option2: 'keuze 2', minutes: 'minuten', seconds: 'seconden', title: 'titel', item_id: 'artikel', quantity: 'aantal', anonymous: 'anoniem',
  scope: 'soort', filter: 'soort', limit: 'aantal', delete_days: 'dagen', question: 'vraag', from: 'van', to: 'naar', start: 'begin', mention: 'vermelden', destination: 'soort',
  disable: 'wissen', channel_type: 'kanaalsoort', category: 'categorie', 'counter-id': 'teller-id',
};
const OMSCHRIJVING = {
  target: 'Om wie gaat het? Mag ook een ID of de precieze naam zijn', user: 'Om wie gaat het? Mag ook een ID of de precieze naam zijn',
  duration: 'Hoe lang, bijvoorbeeld `10m`, `1u` of `1d`', reason: 'Waarom? Dit komt in de logs', users: 'Meerdere leden achter elkaar',
  channel: 'In welk kanaal? Leeg = dit kanaal', role: 'Om welke rol gaat het?', amount: 'Hoeveel',
};
const VOORBEELD = {
  warn: '@Sam spammen in chat', kick: '@Sam luistert niet', ban: '@Sam reclame maken', timeout: '@Sam 10m even afkoelen', untimeout: '@Sam',
  unban: '123456789012345678 mag terugkomen', massban: '@Sam @Alex raid', masskick: '@Sam @Alex raid', purge: '@Sam 20', warnings: '@Sam',
  cases: '', say: 'Welkom allemaal!', dm: '@Sam Kun je even in support komen?', pay: '@Sam 100', rob: '@Sam', gamble: '50', deposit: '100',
  withdraw: '100', fight: '@Sam', roll: '2d6', gcreate: '1d 1 Discord Nitro invites:3', weather: 'Amsterdam', calculate: '12 * 8',
  poll: 'Pizza of friet? | Pizza | Friet', avatar: '@Sam', userinfo: '@Sam', rank: '@Sam', balance: '@Sam', leveladd: '@Sam 2',
  levelremove: '@Sam 1', levelset: '@Sam 5', time: 'Europe/Amsterdam', countdown: '5', close: 'opgelost', priority: 'hoog',
};
const EXTRA = {
  gcreate: 'De giveaway komt in het kanaal giveaways, met een ping voor wie die melding aan heeft.\nZet achter de prijs wat iemand nodig heeft om mee te doen: `invites:3`, `level:5` of `booster:ja`. Dat hoeft niet.',
  gend: 'Makkelijker: klik op **Stoppen** onder de giveaway, of antwoord op het bericht met `,gend`.', greroll: 'Makkelijker: klik op **Opnieuw loten** onder de giveaway, of antwoord op het bericht met `,greroll`.',
  poll: 'Zet een `|` tussen de vraag en de keuzes.', purge: 'Met `,purge 20` wis je de laatste 20 berichten van iedereen, met `,purge @naam 20` alleen die van één persoon.\nBerichten ouder dan 14 dagen kan Discord niet zo verwijderen.',
  timeout: 'Iemand kan zo lang niet typen of praten. Maximaal 28 dagen. Met `,untimeout @naam` haal je het weg.',
  warn: 'Bij 3 waarschuwingen volgt een timeout van 1 uur, bij 5 een kick. Met `,warnings @naam` zie je ze allemaal.', ban: 'Met `,unban ID` maak je het ongedaan.',
  kick: 'Diegene kan met een nieuwe uitnodiging terugkomen.', lock: 'Met `,unlock` gaat het kanaal weer open.',
};
const EIGEN = {
  vc: { tekst: 'Bedien je eigen spraakkanaal. Typ `,vc help` voor alle commando\'s.', gebruik: ['vc help'] },
  raid: { tekst: 'Zet de verificatie dicht of weer open, bijvoorbeeld bij een raid.', gebruik: ['raid aan', 'raid uit'], recht: PermissionFlagsBits.KickMembers },
  test: { tekst: 'Bekijk een voorbeeld van een bericht of een overzicht van alle rechten.', gebruik: ['test welkom', 'test boost', 'test rechten'], recht: PermissionFlagsBits.Administrator },
};
const GROEPEN = [
  ['🛡️ Team', ['Moderation']], ['🎫 Tickets', ['Ticket']], ['💰 Geld', ['Economy']], ['🎮 Leuk', ['Fun', 'Birthday']],
  ['⭐ Levels en activiteit', ['Leveling']], ['🎵 Muziek', ['Music']], ['🎁 Giveaways', ['Giveaway']], ['🧰 Handig', ['Tools', 'Utility', 'Search', 'Core']],
  ['⚙️ Instellen', ['Community', 'JoinToCreate', 'Logging', 'Reaction_roles', 'ServerStats', 'Verification', 'Welcome']],
];
const GROEP_VAN = {
  warn: 0, warnings: 0, kick: 0, ban: 0, unban: 0, timeout: 0, untimeout: 0, purge: 0, lock: 0, unlock: 0, massban: 0, masskick: 0, cases: 0, say: 0, dm: 0,
  claim: 1, close: 1, priority: 1, balance: 2, beg: 2, buy: 2, crime: 2, daily: 2, deposit: 2, eleaderboard: 2, fish: 2, gamble: 2,
  inventory: 2, mine: 2, pay: 2, rob: 2, slut: 2, withdraw: 2, work: 2, fight: 3, flip: 3, roll: 3, count: 3, birthday: 3,
  leaderboard: 4, rank: 4, leveladd: 4, levelremove: 4, levelset: 4, join: 5, music: 5, nowplaying: 5, gcreate: 6, gend: 6, gdelete: 6, greroll: 6,
  avatar: 7, userinfo: 7, serverinfo: 7, weather: 7, calculate: 7, poll: 7, time: 7, todo: 7, search: 7, countdown: 7, randomuser: 7,
  shorten: 7, hexcolor: 7, baseconvert: 7, unixtime: 7, firstmsg: 7, ping: 7, uptime: 7, stats: 7, support: 7, verify: 7,
};

const json = (command) => vertaalCommando(command.data.toJSON());
const zeg = (message, inhoud) => message.reply({ ...inhoud, allowedMentions: { parse: [], repliedUser: false } })
  .catch((error) => logger.warn(`Uitleg sturen mislukt: ${error.message}`));

function zoek(client, getypt) {
  const naam = getypt.toLowerCase();
  return client.commands.get(client.commands.has(naam) ? naam : NL_NAMEN[naam] ?? commandAliases[naam] ?? naam) ?? null;
}

const alleenSlash = (command) => !supportsPrefixExecution(command) || ALLEEN_SLASH.has(command.data.name)
  || getPrefixRestriction(command, [], resolveSubcommandAlias).blocked;

const mag = async (command, member, guildConfig) => await magStaffCommando(member.client, member, command.data.name) ?? memberMeetsCommandPermissions(member, getCommandDefaultPermissions(command.data), {
  guildConfig, commandCategory: command.category,
});

// ---- Uitleg ----

const toon = (optie) => {
  const naam = optie.name === 'target' && optie.type === 3 ? 'naam-of-ID' : OPTIE_NAMEN[optie.name] ?? optie.name;
  return optie.required ? naam : `[${naam}]`;
};

function onderdelen(command, data) {
  const subs = (data.options ?? []).filter((o) => o.type === 1 || o.type === 2);
  return subs.filter((sub) => !getPrefixRestriction(command, [sub.name], resolveSubcommandAlias).blocked);
}

function uitleg(command, getypt, subnaam, melding) {
  const data = json(command);
  const naam = getypt.toLowerCase();
  if (alleenSlash(command)) {
    return { content: `${melding ? `${melding}\n` : ''}**/${data.name}** - ${data.description}\nDeze werkt alleen met een schuine streep: typ \`/${data.name}\`.` };
  }
  const embed = new EmbedBuilder().setColor(KLEUR).setTitle(`,${naam}${subnaam ? ` ${subnaam}` : ''}`);
  const subs = onderdelen(command, data);
  const sub = subs.find((s) => s.name === subnaam);
  const regels = [];
  if (melding) regels.push(`❌ ${melding}`, '');
  regels.push((sub ?? data).description);

  if (subs.length && !sub) {
    const lijst = subs.flatMap((s) => (s.type === 2
      ? s.options.map((x) => [`,${naam} ${s.name} ${x.name}${(x.options ?? []).map((o) => ` ${toon(o)}`).join('')}`, x.description])
      : [[`,${naam} ${s.name}${(s.options ?? []).map((o) => ` ${toon(o)}`).join('')}`, s.description]]));
    embed.addFields({ name: 'Zo gebruik je het', value: lijst.map(([a, b]) => `\`${a}\`\n${b}`).join('\n').slice(0, 1024) });
  } else {
    const opties = ((sub ?? data).options ?? []).filter((o) => o.type > 2);
    const kop = `,${naam}${sub ? ` ${sub.name}` : ''}`;
    const vraagt = data.name === 'poll' ? ' vraag | keuze 1 | keuze 2' : data.name === 'purge' ? ' [@naam] aantal' : opties.map((o) => ` ${toon(o)}`).join('');
    const voorbeeld = !sub && VOORBEELD[data.name];
    embed.addFields({ name: 'Zo gebruik je het', value: `\`${kop}${vraagt}\`${voorbeeld ? `\nBijvoorbeeld: \`${kop} ${voorbeeld}\`` : ''}` });
    if (opties.length && data.name !== 'poll') {
      embed.addFields({
        name: 'Wat vul je in?',
        value: opties.map((o) => {
          const keuzes = o.choices?.length && o.name !== 'duration' ? ` Kies uit: ${o.choices.map((c) => `\`${c.name}\``).join(', ')}` : '';
          return `**${OPTIE_NAMEN[o.name] ?? o.name}**${o.required ? '' : ' (hoeft niet)'} - ${OMSCHRIJVING[o.name] ?? o.description}.${keuzes}`.replace(/([.?!])\./g, '$1');
        }).join('\n').slice(0, 1024),
      });
    }
    if (opties[0]?.type === 6 && opties[0].required) embed.setFooter({ text: 'Tip: antwoord op een bericht van iemand, dan hoef je de naam niet te typen.' });
  }
  if (EXTRA[data.name]) regels.push('', EXTRA[data.name]);
  return { embeds: [embed.setDescription(regels.join('\n').trim())] };
}

function eigenUitleg(naam) {
  const { tekst, gebruik, voorbeeld } = EIGEN[naam] ?? LEDEN_COMMANDOS[naam] ?? STAFF_COMMANDOS[naam];
  return { embeds: [new EmbedBuilder().setColor(KLEUR).setTitle(`,${naam}`).setDescription(tekst)
    .addFields({ name: 'Zo gebruik je het', value: gebruik.map((g) => `\`,${g}\``).join('\n') + (voorbeeld ? `\nBijvoorbeeld: \`,${voorbeeld}\`` : '') })] };
}

async function overzicht(client, member, guildConfig) {
  const lijsten = GROEPEN.map(() => []);
  const slash = [];
  for (const command of new Set(client.commands.values())) {
    if (!command.data?.toJSON || !await mag(command, member, guildConfig)) continue;
    const { name } = command.data;
    if (alleenSlash(command)) { slash.push(name); continue; }
    if (!await isCommandEnabled(client, member.guild.id, name, command.category)) continue;
    lijsten[GROEP_VAN[name] ?? GROEPEN.length - 1].push(name);
  }
  const niveau = await staffNiveau(client, member);
  for (const [naam, c] of Object.entries(STAFF_COMMANDOS)) if (niveau >= c.niveau) lijsten[0].push(naam);
  for (const [naam, c] of Object.entries(LEDEN_COMMANDOS)) lijsten[c.groep ?? 4].push(naam);
  if (member.permissions.has(EIGEN.raid.recht)) lijsten[0].push('raid');
  if (member.permissions.has(EIGEN.test.recht)) lijsten[8].push('test');
  const toonLijst = (namen, teken) => namen.sort().map((n) => `\`${teken}${n}\``).join(' ').slice(0, 1024);
  const embed = new EmbedBuilder().setColor(KLEUR).setTitle('Alle commando\'s')
    .setDescription('Typ een commando zonder iets erachter voor uitleg, of `,help warn`.\nVoor je eigen spraakkanaal: `,vc help`.')
    .addFields(GROEPEN.map(([titel], i) => ({ name: titel, value: toonLijst(lijsten[i], ',') })).filter((f) => f.value));
  if (slash.length) embed.addFields({ name: '/ Alleen met een schuine streep', value: toonLijst(slash, '/') });
  return { embeds: [embed] };
}

/** Alles bij elkaar voor het kanaal van de eigenaar: per groep een embed, met uitleg per commando. */
export async function commandoLijst(client, guild) {
  const ids = await staffRollen(client, guild.id);
  const rolNaam = (niveau) => (niveau >= EIGENAAR ? 'Alleen jij' : `Vanaf ${guild.roles.cache.get(ids[STAFF[niveau - 1].sleutel])?.name ?? STAFF[niveau - 1].naam}`);
  const team = Array.from({ length: EIGENAAR }, () => []);
  const lijsten = GROEPEN.map(() => []);
  const slash = [];
  for (const command of [...new Set(client.commands.values())].sort((a, b) => a.data.name.localeCompare(b.data.name))) {
    const data = json(command);
    if (alleenSlash(command)) { slash.push(`\`/${data.name}\` - ${data.description}`); continue; }
    const regel = (kop, item) => `\`,${kop}${(item.options ?? []).filter((o) => o.type > 2).map((o) => ` ${toon(o)}`).join('')}\` - ${item.description}`;
    const subs = onderdelen(command, data);
    const regels = data.name === 'poll' ? [`\`,poll vraag | keuze 1 | keuze 2\` - ${data.description}`]
      : subs.length ? subs.flatMap((s) => (s.type === 2 ? s.options.map((x) => regel(`${data.name} ${s.name} ${x.name}`, x)) : [regel(`${data.name} ${s.name}`, s)]))
        : [regel(data.name, data)];
    const niveau = niveauVan(data.name) ?? (data.name === 'update' ? EIGENAAR : null);
    (niveau ? team[niveau - 1] : lijsten[GROEP_VAN[data.name] ?? GROEPEN.length - 1]).push(...regels);
  }
  for (const c of Object.values(STAFF_COMMANDOS)) team[c.niveau - 1].push(`\`,${c.gebruik[0]}\` - ${c.tekst.split('\n')[0]}`);
  for (const c of Object.values(LEDEN_COMMANDOS)) lijsten[c.groep ?? 4].push(`${c.gebruik.map((g) => `\`,${g}\``).join(' / ')} - ${c.tekst}`);
  team[2].push(`\`,raid aan\` / \`,raid uit\` - ${EIGEN.raid.tekst}`);
  team[EIGENAAR - 1].push(`\`,test welkom\` / \`,test boost\` / \`,test rechten\` - ${EIGEN.test.tekst}`);
  const groepen = [
    ...team.map((regels, i) => [`🛡️ ${rolNaam(i + 1)}`, regels]),
    ['🔊 Je eigen spraakkanaal', HULP.split('\n')],
    ...GROEPEN.map(([titel], i) => [titel, lijsten[i]]).slice(1),
    ['/ Alleen met een schuine streep', slash],
  ];
  const embeds = [];
  for (const [titel, regels] of groepen) {
    let stuk = '';
    let deel = 0;
    const klaar = () => { if (stuk) embeds.push(new EmbedBuilder().setColor(KLEUR).setTitle(deel++ ? `${titel} (vervolg)` : titel).setDescription(stuk.trim()).toJSON()); stuk = ''; };
    for (const r of regels) { if (stuk.length + r.length > 3800) klaar(); stuk += `${r}\n`; }
    klaar();
  }
  return embeds;
}

// ---- Invoer lezen ----

function afstand(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

async function lijktOp(client, getypt, magZien) {
  if (getypt.length < 4) return null;
  const namen = new Set([...client.commands.keys(), ...Object.keys(commandAliases), ...Object.keys(NL_NAMEN)].filter((n) => n.length > 2));
  let beste = null;
  for (const naam of namen) {
    const score = afstand(getypt, naam);
    if (score > (getypt.length > 6 ? 2 : 1) || (beste && score >= beste.score)) continue;
    const command = zoek(client, naam);
    if (command && await magZien(command)) beste = { naam, score };
  }
  return beste?.naam ?? null;
}

/** 10m, 1u, 2d of 30 (minuten) -> minuten */
function minuten(invoer) {
  const match = invoer.match(/^(\d{1,6})\s*(m|min|minuten?|u|uur|h|d|dag|dagen|w|week|weken)?$/i);
  if (!match) return null;
  const soort = (match[2] ?? 'm')[0].toLowerCase();
  const aantal = Number(match[1]) * { m: 1, u: 60, h: 60, d: 1440, w: 10080 }[soort];
  return aantal > 0 && aantal <= MAX_TIMEOUT ? aantal : null;
}

const JA = /^(ja|aan|true|yes|1)$/i;
const NEE = /^(nee|uit|false|no|0)$/i;
const pak = (rest) => {
  const m = rest.match(/^"([^"]*)"\s*([\s\S]*)$/) ?? rest.match(/^(\S+)\s*([\s\S]*)$/);
  return m ? [m[1], m[2]] : ['', ''];
};

/** Zet de tekst om naar waarden in de volgorde van de opties. Geeft { waarden } of { fout }. */
async function lees(opties, tekst, message, commandoNaam) {
  const { guild } = message;
  let rest = tekst.trim();
  if (commandoNaam === 'poll' && rest.includes('|')) return { waarden: rest.split('|').map((d) => d.trim()).filter(Boolean).slice(0, 11) };

  // ,purge @naam 20 en ,purge 20 @naam mogen allebei.
  if (commandoNaam === 'purge') rest = rest.replace(/^(\S+)\s+(\d{1,3})$/, (heel, wie, aantal) => (/^\d{1,3}$/.test(wie) ? heel : `${aantal} ${wie}`));
  if (commandoNaam === 'purge' && /^<@!?\d+>$/.test(rest)) return { fout: 'Zet er een aantal achter, bijvoorbeeld `,purge @naam 20`.' };

  const waarden = [];
  const vrij = opties.filter((o) => o.type === 3 && !o.choices?.length && o.name !== 'users');
  const eind = vrij.at(-1);
  // Alleen de rest van de regel pakken als er niets verplichts meer na komt.
  const laatste = eind && !opties.slice(opties.indexOf(eind) + 1).some((o) => o.required && o.type !== 7) ? eind : null;
  // "tekst #kanaal": het kanaal achteraan hoort niet bij de tekst.
  const kanaalNa = laatste && opties.slice(opties.indexOf(laatste) + 1).find((o) => o.type === 7);
  let kanaalId = null;
  if (kanaalNa) {
    const m = rest.match(/\s+<#(\d+)>$/);
    if (m) { kanaalId = m[1]; rest = rest.slice(0, m.index); }
  }

  for (const optie of opties) {
    const naam = OPTIE_NAMEN[optie.name] ?? optie.name;
    if (optie === kanaalNa) { waarden.push(kanaalId ?? undefined); continue; }
    if (optie.type === 6 && optie === opties[0] && message.reference?.messageId && !/^(<@!?\d+>|\d{17,20})(\s|$)/.test(rest)) {
      const bron = await message.fetchReference().catch(() => null);
      if (bron) { await guild.members.fetch(bron.author.id).catch(() => null); waarden.push(bron.author.id); continue; }
    }
    if (!rest && optie.name === 'messageid' && message.reference?.messageId) { waarden.push(message.reference.messageId); continue; }
    if (!rest) {
      if (optie.required) return { fout: `Je bent **${naam}** vergeten.` };
      waarden.push(undefined);
      continue;
    }
    if (optie.name === 'users') {
      const ids = rest.match(/^(?:(?:<@!?\d{17,20}>|\d{17,20})[\s,]*)+/)?.[0];
      if (!ids) return { fout: 'Noem eerst de leden, met een @ of hun ID.' };
      waarden.push(ids.trim());
      rest = rest.slice(ids.length).trim();
      continue;
    }
    if (optie === laatste) { waarden.push(rest.replace(/^"([^"]*)"$/, '$1')); rest = ''; continue; }

    const [stuk, over] = pak(rest);
    let waarde = stuk;
    if (optie.type === 6) {
      waarde = await zoekLid(guild, stuk);
      if (!waarde) return { fout: `Ik kan **${stuk.slice(0, 50)}** niet vinden. Vermeld iemand met een @.` };
    } else if (optie.name === 'duration' && optie.type === 4) {
      waarde = minuten(stuk);
      if (!waarde) return { fout: `**${stuk.slice(0, 50)}** is geen goede tijd. Gebruik bijvoorbeeld \`10m\`, \`1u\` of \`1d\`.` };
    } else if (optie.choices?.length) {
      const zoekt = stuk.toLowerCase();
      waarde = optie.choices.find((c) => [String(c.value), c.name].some((n) => n.toLowerCase() === zoekt))?.value;
      if (waarde === undefined) return { fout: `**${stuk.slice(0, 50)}** ken ik niet bij ${naam}.` };
    } else if (optie.type === 4 || optie.type === 10) {
      if (!/^-?\d+$/.test(stuk)) return { fout: `Bij **${naam}** hoort een getal, geen "${stuk.slice(0, 50)}".` };
      if (optie.min_value !== undefined && Number(stuk) < optie.min_value) return { fout: `**${naam}** moet minstens ${optie.min_value} zijn.` };
      if (optie.max_value !== undefined && Number(stuk) > optie.max_value) return { fout: `**${naam}** mag hoogstens ${optie.max_value} zijn.` };
    } else if (optie.type === 5) {
      if (!JA.test(stuk) && !NEE.test(stuk)) return { fout: `Bij **${naam}** hoort \`ja\` of \`nee\`.` };
      waarde = String(JA.test(stuk));
    } else if (optie.type === 7) {
      waarde = guild.channels.cache.get(stuk.match(/^<#(\d+)>$/)?.[1] ?? stuk)?.id;
      if (!waarde) return { fout: `Het kanaal **${stuk.slice(0, 50)}** kan ik niet vinden. Gebruik een #.` };
    } else if (optie.type === 8) {
      const id = stuk.match(/^<@&(\d+)>$/)?.[1] ?? stuk;
      waarde = (guild.roles.cache.get(id) ?? guild.roles.cache.find((r) => r.name.toLowerCase() === stuk.toLowerCase()))?.id;
      if (!waarde) return { fout: `De rol **${stuk.slice(0, 50)}** kan ik niet vinden.` };
    }
    waarden.push(String(waarde));
    rest = over.trim();
  }
  return { waarden };
}

/**
 * Leest een bericht met een komma. Geeft null (hoort niet bij ons), { klaar: true } (uitleg gestuurd)
 * of { commandName, args } om uit te voeren. De rechten worden daarna nog een keer gecontroleerd.
 */
export async function leesKomma(message, client, guildConfig) {
  // Zoals bij Statbot: S?me en S?top.
  const statbot = message.content.match(/^s\?\s?(me|top|m)(?:\s+([\s\S]*))?$/i);
  if (statbot) { await zeg(message, await voerLedenCommando(message, client, statbot[1].toLowerCase() === 'top' ? 'actief' : 'me', (statbot[2] ?? '').trim())); return { klaar: true }; }
  const match = message.content.match(/^,(8b(?:all)?|[a-z][a-z0-9-]*)(?:\s+([\s\S]*))?$/i);
  if (!match) return null;
  const getypt = match[1].toLowerCase();
  let tekst = (match[2] ?? '').trim();
  const { member } = message;
  const magZien = (command) => mag(command, member, guildConfig);
  const klaar = { klaar: true };

  if (['help', 'h', 'hulp', 'uitleg', 'info', 'commands', 'cmds'].includes(getypt) && !(getypt === 'commands' && tekst)) {
    const over = tekst.replace(/^[,/]/, '').split(/\s+/);
    if (!over[0]) { await zeg(message, await overzicht(client, member, guildConfig)); return klaar; }
    const naam = over[0].toLowerCase();
    const vanLeden = LEDEN_ALIAS[naam] ?? naam;
    if (LEDEN_COMMANDOS[vanLeden]) { await zeg(message, eigenUitleg(vanLeden)); return klaar; }
    const staf = STAFF_ALIAS[naam] ?? naam;
    if (STAFF_COMMANDOS[staf] && await staffNiveau(client, member) >= STAFF_COMMANDOS[staf].niveau) { await zeg(message, eigenUitleg(staf)); return klaar; }
    if (EIGEN[naam]) { await zeg(message, eigenUitleg(naam)); return klaar; }
    const command = zoek(client, naam);
    if (command && await magZien(command)) await zeg(message, uitleg(command, naam, over[1]?.toLowerCase()));
    else await zeg(message, { content: 'Dat commando ken ik niet. Typ `,help` voor de lijst.' });
    return klaar;
  }

  const vanLeden = LEDEN_ALIAS[getypt] ?? getypt;
  if (LEDEN_COMMANDOS[vanLeden]) { await zeg(message, await voerLedenCommando(message, client, vanLeden, tekst)); return klaar; }

  const staf = STAFF_ALIAS[getypt] ?? getypt;
  if (STAFF_COMMANDOS[staf]) {
    if (await staffNiveau(client, member) < STAFF_COMMANDOS[staf].niveau) await zeg(message, { content: '🔒 Dit commando is alleen voor het team.' });
    else if (!tekst && !message.reference && !STAFF_COMMANDOS[staf].zonder) await zeg(message, eigenUitleg(staf));
    else await zeg(message, { content: await voerStaffCommando(message, client, staf, tekst) });
    return klaar;
  }

  if (EIGEN[getypt]) {
    if (!EIGEN[getypt].recht || member.permissions.has(EIGEN[getypt].recht)) await zeg(message, eigenUitleg(getypt));
    else await zeg(message, { content: '🔒 Dit commando is alleen voor het team.' });
    return klaar;
  }

  const command = zoek(client, getypt);
  if (!command && !SNEL_MUZIEK.has(getypt)) {
    const bedoeld = await lijktOp(client, getypt, magZien);
    if (!bedoeld) return null;
    await zeg(message, uitleg(zoek(client, bedoeld), bedoeld, null, `\`,${getypt}\` bestaat niet. Bedoel je \`,${bedoeld}\`?`));
    return klaar;
  }

  const doel = command ?? client.commands.get('music');
  if (!command) tekst = `${getypt} ${tekst}`.trim();
  if (!doel) return null;
  const toonNaam = command ? getypt : 'music';
  if (!await magZien(doel)) { await zeg(message, { content: '🔒 Dit commando is alleen voor het team.' }); return klaar; }
  if (alleenSlash(doel)) { await zeg(message, uitleg(doel, toonNaam)); return klaar; }

  const data = json(doel);
  const subs = onderdelen(doel, data);
  const pad = [];
  let opties = (data.options ?? []).filter((o) => o.type > 2);
  if (subs.length) {
    let niveau = subs;
    while (niveau.length) {
      const [stuk, over] = pak(tekst);
      const zoekt = stuk.toLowerCase();
      const sub = niveau.find((s) => s.name === zoekt) ?? niveau.find((s) => s.name === resolveSubcommandAlias(zoekt || '-'));
      if (!sub) {
        const alleenPaneel = zoekt && (data.options ?? []).some((o) => o.name === zoekt);
        await zeg(message, uitleg(doel, toonNaam, null, alleenPaneel ? `Dit onderdeel werkt alleen als \`/${data.name} ${zoekt}\`.` : zoekt ? `**${stuk.slice(0, 50)}** ken ik niet bij dit commando.` : null));
        return klaar;
      }
      pad.push(sub.name);
      tekst = over.trim();
      niveau = sub.type === 2 ? sub.options : [];
      opties = (sub.options ?? []).filter((o) => o.type > 2);
    }
  }

  // Alleen het commando getypt terwijl er iets bij hoort: uitleg zonder foutmelding.
  if (!tekst && !message.reference && opties.some((o) => o.required)) {
    await zeg(message, uitleg(doel, toonNaam, pad.length === 1 ? pad[0] : null));
    return klaar;
  }
  if (data.name === 'poll' && !tekst.includes('"') && tekst.split('|').filter((d) => d.trim()).length < 3) {
    await zeg(message, uitleg(doel, toonNaam, null, 'Een poll heeft een vraag en minstens twee keuzes nodig.'));
    return klaar;
  }
  const { waarden, fout } = await lees(opties, tekst, message, data.name);
  if (fout) { await zeg(message, uitleg(doel, toonNaam, pad.length === 1 ? pad[0] : null, fout)); return klaar; }
  return { commandName: data.name, args: [...pad, ...waarden], wisBericht: WIS_EIGEN_BERICHT.has(data.name) };
}
