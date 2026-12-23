// Commando's om samen te gebruiken: afk, ship, gif-reacties, trouwen, 8ball, rate, wat heb je liever, truth or dare, quote en herinneringen.
import { createHash, randomInt } from 'node:crypto';
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags } from 'discord.js';
import { DOEN, KEUZES, WAARHEID } from './leukTeksten.js';
import { haalAvatar, laadTekenaar, leesbareNaam } from './welkomstkaart.js';
import { zoekLid } from './staff.js';
import { checkRateLimit } from '../utils/rateLimiter.js';
import { Mutex } from '../utils/mutex.js';
import { logger } from '../utils/logger.js';

const GROEN = 0x43d17a;
const kies = (lijst) => lijst[randomInt(lijst.length)];
const vast = (tekst, tot) => createHash('sha256').update(tekst).digest().readUInt32BE(0) % tot; // zelfde vraag, zelfde antwoord
const knop = (id, label, emoji, stijl = ButtonStyle.Secondary) => { const b = new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(stijl); return emoji ? b.setEmoji(emoji) : b; };
const rij = (...knoppen) => [new ActionRowBuilder().addComponents(knoppen)];
const kaal = (naam) => naam.replace(/[*_`~|\\<>[\]()#]/g, '').trim() || 'lid';
const ONBEKEND = { content: 'Ik kan die persoon niet vinden. Vermeld iemand met een @.' };

/** Alle genoemde leden op volgorde; bij een antwoord op een bericht telt de schrijver daarvan mee. */
async function genoemd(message, tekst) {
  const uit = [];
  for (const stuk of tekst.split(/\s+/).filter(Boolean).slice(0, 4)) {
    const id = await zoekLid(message.guild, stuk);
    const lid = id && message.guild.members.cache.get(id);
    if (lid && !uit.includes(lid)) uit.push(lid);
  }
  if (!uit.length && !tekst && message.reference?.messageId) {
    const bron = await message.fetchReference().catch(() => null);
    const lid = bron && await message.guild.members.fetch(bron.author.id).catch(() => null);
    if (lid) uit.push(lid);
  }
  return uit;
}

// ---- afk ----

const afkSleutel = (guildId) => `guild:${guildId}:afk`;
const afkStand = new Map(); // server-id -> { lid-id: { reden, op } }
async function leesAfk(client, guildId) {
  if (!afkStand.has(guildId)) afkStand.set(guildId, await client.db.get(afkSleutel(guildId), null) ?? {});
  return afkStand.get(guildId);
}

async function zetAfk(message, client, tekst) {
  const stand = await leesAfk(client, message.guild.id);
  const reden = tekst.replace(/\s+/g, ' ').slice(0, 200);
  stand[message.author.id] = { reden, op: Date.now() };
  await client.db.set(afkSleutel(message.guild.id), stand);
  return { content: `💤 Je bent nu afk${reden ? `: ${reden}` : ''}. Zodra je weer iets typt, haal ik het weg.`, flags: MessageFlags.SuppressEmbeds };
}

const stil = { parse: [], repliedUser: false };
/** Bij elk bericht: is de schrijver terug, of noemt hij iemand die afk is? */
export async function behandelAfk(message, client) {
  try {
    const stand = await leesAfk(client, message.guild.id);
    if (!Object.keys(stand).length || message.channel.name?.endsWith('・tellen')) return;
    const ik = stand[message.author.id];
    if (ik && !/^,afk\b/i.test(message.content)) {
      delete stand[message.author.id];
      await client.db.set(afkSleutel(message.guild.id), stand);
      const antwoord = await message.reply({ content: `👋 Welkom terug! Je was afk sinds <t:${Math.floor(ik.op / 1000)}:R>.`, allowedMentions: stil });
      setTimeout(() => antwoord.delete().catch(() => {}), 10_000).unref();
    }
    const weg = [...message.mentions.users.keys()].filter((id) => stand[id] && id !== message.author.id).slice(0, 3);
    if (!weg.length || !await checkRateLimit(`afk:${message.channelId}:${weg.join()}`, 1, 30_000)) return;
    await message.reply({
      content: weg.map((id) => `💤 <@${id}> is afk${stand[id].reden ? `: ${stand[id].reden}` : ''} (<t:${Math.floor(stand[id].op / 1000)}:R>)`).join('\n'),
      allowedMentions: stil, flags: MessageFlags.SuppressEmbeds,
    });
  } catch (error) {
    logger.warn(`Afk verwerken mislukt: ${error.message}`);
  }
}

// ---- ship en rate ----

async function ship(message, client, tekst) {
  const leden = await genoemd(message, tekst);
  if (!leden.length) return { content: 'Wie wil je shippen? Bijvoorbeeld `,ship @Sam @Alex`, of `,ship @Sam` met jezelf.' };
  const [a, b] = leden.length > 1 ? leden : [message.member, leden[0]];
  if (a.id === b.id) return { content: 'Van jezelf houden is ook belangrijk. 100%. 💚' };
  const score = vast([a.id, b.id].sort().join('+'), 101);
  const [na, nb] = [leesbareNaam(a), leesbareNaam(b)];
  const samen = kaal([...na].slice(0, Math.ceil([...na].length / 2)).join('') + [...nb].slice(Math.floor([...nb].length / 2)).join(''));
  const oordeel = [[90, 'Gemaakt voor elkaar! 💍'], [70, 'Hier zit echt iets in. 😍'], [50, 'Dat kan wat worden. 😊'], [30, 'Goede vrienden, meer niet. 🤝'], [10, 'Dat wordt lastig. 😬'], [0, 'Niet doen. 💀']].find(([min]) => score >= min)[1];
  const vol = Math.round(score / 10);
  // Geen embed: daar haalt de bot de emoji's uit.
  return { content: `💘 <@${a.id}> en <@${b.id}>\n${'🟩'.repeat(vol)}${'⬛'.repeat(10 - vol)} **${score}%**\n${oordeel}\n-# Jullie naam: ${samen}` };
}

async function rate(message, client, tekst) {
  const leden = await genoemd(message, tekst);
  if (tekst && !leden.length) return ONBEKEND;
  const lid = leden[0] ?? message.member;
  const cijfer = 1 + vast(`${lid.id}:${new Date().toISOString().slice(0, 10)}`, 10);
  const erbij = ['Au. 💀', 'Morgen beter. 🥲', 'Kan ermee door. 😅', 'Net niet. 🫠', 'Precies gemiddeld. 😐', 'Voldoende! 👍', 'Netjes. 😎', 'Lekker bezig! 🔥', 'Bijna perfect. 🤩', 'Een tien! 👑'][cijfer - 1];
  return { content: `📊 <@${lid.id}> krijgt vandaag een **${cijfer}/10**. ${erbij}` };
}

// ---- knuffel, slap, kus ----

const ACTIES = {
  knuffel: { pad: 'hug', tekst: (a, b) => `🤗 ${a} geeft ${b} een knuffel!`, zelf: 'Kom hier, dan krijg je er een van mij. 🤗' },
  slap: { pad: 'slap', tekst: (a, b) => `👋 ${a} geeft ${b} een klap!`, zelf: 'Jezelf slaan? Doe maar niet. 😅' },
  kus: { pad: 'kiss', tekst: (a, b) => `😘 ${a} geeft ${b} een kus!`, zelf: 'Pak een spiegel. 😘' },
};

async function haalGif(pad) {
  const response = await fetch(`https://nekos.best/api/v2/${pad}`, { headers: { 'User-Agent': 'VanDaaroBot (https://github.com/Yassineenee/TitanBot)' }, signal: AbortSignal.timeout(4000) });
  if (!response.ok) throw new Error(`status ${response.status}`);
  const gif = (await response.json())?.results?.[0];
  if (!gif?.url?.startsWith('https://nekos.best/')) throw new Error('onverwacht antwoord');
  return gif;
}

const actie = (naam) => async (message, client, tekst) => {
  const { pad, tekst: zin, zelf } = ACTIES[naam];
  const [lid] = await genoemd(message, tekst);
  if (!lid) return tekst ? ONBEKEND : { content: `Wie? Bijvoorbeeld \`,${naam} @Sam\`.` };
  if (lid.id === message.author.id) return { content: zelf };
  const gif = await haalGif(pad).catch((error) => { logger.warn(`Gif ophalen mislukt: ${error.message}`); return null; });
  return {
    content: zin(`<@${message.author.id}>`, `<@${lid.id}>`),
    ...(gif && { embeds: [new EmbedBuilder().setColor(GROEN).setImage(gif.url).setFooter({ text: `Uit: ${String(gif.anime_name ?? 'onbekend').slice(0, 100)} (nekos.best)` })] }),
  };
};

// ---- trouwen ----

const trouwSleutel = (guildId) => `guild:${guildId}:huwelijken`;
const huwelijken = async (client, guildId) => await client.db.get(trouwSleutel(guildId), null) ?? {};
const AANZOEK_GELDIG = 10 * 60_000;

async function trouw(message, client, tekst) {
  const alle = await huwelijken(client, message.guild.id);
  const ik = message.author.id;
  const [lid] = await genoemd(message, tekst);
  if (!lid) {
    if (tekst) return ONBEKEND;
    return { content: alle[ik] ? `💍 Je bent getrouwd met <@${alle[ik].met}> sinds <t:${Math.floor(alle[ik].op / 1000)}:D>.` : 'Je bent nog niet getrouwd. Vraag iemand met `,trouw @naam`.' };
  }
  if (lid.id === ik) return { content: 'Met jezelf trouwen kan niet. 😅' };
  if (lid.user.bot) return { content: 'Ik ben al getrouwd met deze server. 💚' };
  if (alle[ik]) return { content: `Je bent al getrouwd met <@${alle[ik].met}>. Eerst \`,scheiden\`.` };
  if (alle[lid.id]) return { content: `<@${lid.id}> is al getrouwd met iemand anders. 💔` };
  return {
    content: `💍 <@${lid.id}>, <@${ik}> vraagt je ten huwelijk! Wat zeg je?\n-# Je hebt 10 minuten om te antwoorden.`,
    components: rij(knop(`trouwja:${ik}:${lid.id}`, 'Ja, ik wil', '💚', ButtonStyle.Success), knop(`trouwnee:${ik}:${lid.id}`, 'Nee', '💔')),
  };
}

const antwoordAanzoek = (ja) => async (interaction, client, [van, aan]) => {
  const alleenJij = (content) => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  if (!ja && interaction.user.id === van) return void await interaction.update({ content: `<@${van}> heeft het aanzoek ingetrokken.`, components: [], allowedMentions: { parse: [] } });
  if (interaction.user.id !== aan) return void await alleenJij('Dit aanzoek is niet voor jou.');
  if (Date.now() - interaction.message.createdTimestamp > AANZOEK_GELDIG) return void await interaction.update({ content: '⌛ Dit aanzoek is verlopen.', components: [], allowedMentions: { parse: [] } });
  if (!ja) return void await interaction.update({ content: `💔 <@${aan}> zegt nee tegen <@${van}>.`, components: [], allowedMentions: { parse: [] } });
  const gelukt = await Mutex.runExclusive(`huwelijk:${interaction.guildId}`, async () => {
    const alle = await huwelijken(client, interaction.guildId);
    if (alle[van] || alle[aan]) return false;
    const op = Date.now();
    alle[van] = { met: aan, op };
    alle[aan] = { met: van, op };
    await client.db.set(trouwSleutel(interaction.guildId), alle);
    return true;
  });
  await interaction.update({ content: gelukt ? `🎉 <@${van}> en <@${aan}> zijn nu getrouwd! 💍` : 'Een van jullie is intussen al getrouwd.', components: [], allowedMentions: { parse: [] } });
};

const scheiden = (message, client) => Mutex.runExclusive(`huwelijk:${message.guild.id}`, async () => {
  const alle = await huwelijken(client, message.guild.id);
  const met = alle[message.author.id]?.met;
  if (!met) return { content: 'Je bent niet getrouwd.' };
  delete alle[message.author.id];
  delete alle[met];
  await client.db.set(trouwSleutel(message.guild.id), alle);
  return { content: `💔 <@${message.author.id}> en <@${met}> zijn gescheiden.` };
});

// ---- 8ball ----

const ANTWOORDEN = [
  'Zeker weten.', 'Ja, honderd procent.', 'Ziet er goed uit.', 'Ik denk het wel.', 'Reken er maar op.', 'Alles wijst op ja.', 'Wallah, ja.',
  'Vraag het later nog eens.', 'Daar zeg ik niks over.', 'Moeilijk te zeggen.', 'Wat denk je zelf?', 'Misschien.',
  'Ik denk het niet.', 'Nee.', 'Vergeet het maar.', 'Echt niet.', 'Ziet er slecht uit.', 'Droom lekker verder.',
];
const bal = async (message, client, tekst) => ({ content: tekst ? `🎱 ${kies(ANTWOORDEN)}` : 'Stel een vraag, bijvoorbeeld `,8ball word ik rijk?`' });

// ---- wat heb je liever ----

const stemSleutel = (guildId) => `guild:${guildId}:wvj`;
const MAX_STEMMINGEN = 30;

function toonKeuze({ vraag, a, b }, id) {
  const [eerste, tweede] = KEUZES[vraag];
  const totaal = a.length + b.length;
  const deel = (n) => (totaal ? ` · **${Math.round((n / totaal) * 100)}%** (${n})` : '');
  return {
    content: `### 🤔 Wat heb je liever?\n🅰️ ${eerste}${deel(a.length)}\n🅱️ ${tweede}${deel(b.length)}`,
    components: rij(knop(`wvj:${id}:a`, 'Eerste', '🅰️', ButtonStyle.Primary), knop(`wvj:${id}:b`, 'Tweede', '🅱️', ButtonStyle.Danger)),
  };
}

const wvj = (message, client) => Mutex.runExclusive(`wvj:${message.guild.id}`, async () => {
  const alle = Object.entries(await client.db.get(stemSleutel(message.guild.id), null) ?? {});
  const net = alle.map(([, s]) => s.vraag).slice(-20);
  const over = KEUZES.map((_, i) => i).filter((i) => !net.includes(i));
  const nieuw = { vraag: kies(over.length ? over : KEUZES.map((_, i) => i)), a: [], b: [], op: Date.now() };
  // Een database geeft de volgorde niet altijd terug, dus op tijd sorteren.
  const bewaren = alle.sort(([, x], [, y]) => x.op - y.op).slice(1 - MAX_STEMMINGEN);
  await client.db.set(stemSleutel(message.guild.id), Object.fromEntries([...bewaren, [message.id, nieuw]]));
  return toonKeuze(nieuw, message.id);
});

async function stem(interaction, client, [id, kant]) {
  await Mutex.runExclusive(`wvj:${interaction.guildId}`, async () => {
    const alle = await client.db.get(stemSleutel(interaction.guildId), null) ?? {};
    const s = alle[id];
    if (!s || !KEUZES[s.vraag]) return void await interaction.reply({ content: 'Deze vraag is te oud om nog op te stemmen. Typ `,wvj` voor een nieuwe.', flags: MessageFlags.Ephemeral });
    for (const k of ['a', 'b']) s[k] = s[k].filter((x) => x !== interaction.user.id);
    s[kant === 'b' ? 'b' : 'a'].push(interaction.user.id);
    await client.db.set(stemSleutel(interaction.guildId), alle);
    await interaction.update(toonKeuze(s, id));
  });
}

// ---- truth or dare ----

const tdKnoppen = () => rij(knop('td:w', 'Truth', '💬', ButtonStyle.Primary), knop('td:d', 'Dare', '🔥', ButtonStyle.Danger), knop('td:r', 'Verras me', '🎲'));
const tdVraag = (soort, userId) => {
  const waarheid = soort === 'r' ? randomInt(2) === 0 : soort === 'w';
  return { content: `${waarheid ? '💬 **Truth**' : '🔥 **Dare**'} voor <@${userId}>\n${kies(waarheid ? WAARHEID : DOEN)}`, components: tdKnoppen(), allowedMentions: { parse: [] } };
};
async function td(message, client, tekst) {
  const soort = /^(truth|waarheid|t|w)$/i.test(tekst) ? 'w' : /^(dare|doen|d)$/i.test(tekst) ? 'd' : null;
  return soort ? tdVraag(soort, message.author.id) : { content: '🎭 **Truth or dare?** Kies maar.', components: tdKnoppen() };
}
async function tdKnop(interaction, client, [soort]) {
  if (!await checkRateLimit(`${interaction.user.id}:td`, 4, 20_000)) return void await interaction.reply({ content: 'Rustig aan, doe eerst deze.', flags: MessageFlags.Ephemeral });
  await interaction.reply(tdVraag(soort, interaction.user.id));
}

// ---- quote ----

const LEESBAAR = /[^\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{N}\p{P}\p{M}\p{Sc}\p{Sm} \n]/gu;

export async function tekenQuote({ tekst, naam, gebruiker, avatar }) {
  const [w, h] = [1200, 600];
  const { createCanvas } = await laadTekenaar();
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0b0f0d';
  ctx.fillRect(0, 0, w, h);
  if (avatar) ctx.drawImage(avatar, 0, 0, h, h);
  const waas = ctx.createLinearGradient(120, 0, h, 0);
  waas.addColorStop(0, 'rgba(11, 15, 13, 0.15)');
  waas.addColorStop(1, 'rgba(11, 15, 13, 1)');
  ctx.fillStyle = waas;
  ctx.fillRect(0, 0, h + 1, h);

  const [links, breedte, hoogte] = [570, 570, 380];
  const breek = (grootte) => {
    ctx.font = `${grootte}px KaartVet`;
    const regels = [];
    for (const alinea of tekst.split('\n')) {
      let regel = '';
      for (let woord of alinea.split(' ').filter(Boolean)) {
        while (ctx.measureText(woord).width > breedte) { // een heel lang woord afbreken
          if (regel) { regels.push(regel); regel = ''; }
          let n = [...woord].length;
          while (n > 1 && ctx.measureText([...woord].slice(0, n).join('')).width > breedte) n--;
          regels.push([...woord].slice(0, n).join(''));
          woord = [...woord].slice(n).join('');
        }
        const samen = regel ? `${regel} ${woord}` : woord;
        if (ctx.measureText(samen).width > breedte) { regels.push(regel); regel = woord; } else regel = samen;
      }
      if (regel) regels.push(regel);
    }
    return regels;
  };
  let grootte = 60;
  let regels = breek(grootte);
  while (regels.length * grootte * 1.28 > hoogte && grootte > 22) regels = breek(grootte -= 2);
  const hoog = grootte * 1.28;
  let y = h / 2 - 40 - (regels.length * hoog) / 2 + grootte * 0.9;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  const x = links + breedte / 2;
  for (const regel of regels) { ctx.fillText(regel, x, y); y += hoog; }
  y += 14;
  ctx.fillStyle = '#43d17a';
  ctx.font = '34px KaartVet';
  ctx.fillText(naam, x, y + 18, breedte);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
  ctx.font = '24px KaartGewoon';
  ctx.fillText(`@${gebruiker}`, x, y + 52, breedte);
  return canvas.encode('png');
}

async function quote(message) {
  if (!message.reference?.messageId) return { content: 'Antwoord op een bericht en typ dan `,quote`.' };
  const bron = await message.fetchReference().catch(() => null);
  if (!bron?.author) return { content: 'Dat bericht kan ik niet vinden.' };
  const tekst = bron.cleanContent.replace(/<a?:(\w+):\d+>/g, '').replace(/^(?:#{1,3}|-#|>{1,3}) /gm, '').replace(/\*\*|__|~~|\|\||`/g, '').replace(LEESBAAR, '').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
  if (!/[\p{L}\p{N}]/u.test(tekst)) return { content: 'In dat bericht staat geen tekst die ik op een plaatje kan zetten.' };
  if (tekst.length > 400) return { content: 'Dat bericht is te lang. Maximaal 400 tekens.' };
  const lid = await message.guild.members.fetch(bron.author.id).catch(() => null);
  const wie = lid ?? { displayName: bron.author.globalName ?? bron.author.username, user: bron.author, displayAvatarURL: (o) => bron.author.displayAvatarURL(o) };
  const avatar = await haalAvatar(wie).catch(() => null);
  const plaatje = await tekenQuote({ tekst, naam: leesbareNaam(wie), gebruiker: bron.author.username, avatar });
  return { files: [new AttachmentBuilder(plaatje, { name: 'quote.png', description: `Quote van ${leesbareNaam(wie)}: ${tekst}`.slice(0, 1000) })] };
}

// ---- herinneringen ----

const herinnerSleutel = (guildId) => `guild:${guildId}:herinneringen`;
const MAX_PER_LID = 10;
const DUUR = { m: 60_000, u: 3_600_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };

export function leesHerinnering(tekst) {
  const m = tekst.match(/^(?:over|in)?\s*(\d{1,4})\s*(minuten|minuut|min|m|uren|uur|u|h|dagen|dag|d|weken|week|w)(?=\s|$)\s*([\s\S]*)$/i);
  if (!m) return null;
  const ms = Number(m[1]) * DUUR[m[2][0].toLowerCase()];
  return ms >= 60_000 && ms <= 90 * DUUR.d ? { ms, wat: m[3].replace(/^(om te|dat|aan)\s+/i, '').replace(/\s+/g, ' ').trim().slice(0, 300) } : null;
}

const herinner = (message, client, tekst) => Mutex.runExclusive(`herinner:${message.guild.id}`, async () => {
  const sleutel = herinnerSleutel(message.guild.id);
  const alle = await client.db.get(sleutel, null) ?? [];
  const mijn = alle.filter((h) => h.wie === message.author.id).sort((a, b) => a.op - b.op);
  if (/^(lijst|list)$/i.test(tekst)) {
    return { content: mijn.length ? `⏰ **Jouw herinneringen**\n${mijn.map((h, i) => `**${i + 1}.** <t:${Math.floor(h.op / 1000)}:R> ${h.wat || '(geen tekst)'}`).join('\n')}\n-# Weghalen: \`,herinner wis 1\``.slice(0, 2000) : 'Je hebt geen herinneringen staan.', flags: MessageFlags.SuppressEmbeds };
  }
  const wis = tekst.match(/^(?:wis|verwijder)\s+(\d+)$/i);
  if (wis) {
    const weg = mijn[Number(wis[1]) - 1];
    if (!weg) return { content: 'Dat nummer staat niet in je lijst. Kijk met `,herinner lijst`.' };
    await client.db.set(sleutel, alle.filter((h) => h.id !== weg.id));
    return { content: '🗑️ Weggehaald.' };
  }
  const nieuw = leesHerinnering(tekst);
  if (!nieuw) return { content: 'Wanneer? Bijvoorbeeld `,herinner 2u huiswerk`, `,herinner 30m pizza uit de oven` of `,herinner 1d`. Maximaal 90 dagen.' };
  if (mijn.length >= MAX_PER_LID) return { content: `Je hebt er al ${MAX_PER_LID} staan. Haal er eerst een weg met \`,herinner wis 1\`.` };
  const op = Date.now() + nieuw.ms;
  await client.db.set(sleutel, [...alle, { id: message.id, wie: message.author.id, kanaal: message.channelId, wat: nieuw.wat, op }]);
  return { content: `⏰ Ik herinner je <t:${Math.floor(op / 1000)}:R>${nieuw.wat ? ` aan: ${nieuw.wat}` : ''}.`, flags: MessageFlags.SuppressEmbeds };
});

/** Elke minuut: wat aan de beurt is versturen. Eerst weghalen, dan sturen, zodat niets dubbel komt. */
export async function stuurHerinneringen(client) {
  for (const guild of client.guilds.cache.values()) {
    const nu = await Mutex.runExclusive(`herinner:${guild.id}`, async () => {
      const alle = await client.db.get(herinnerSleutel(guild.id), null) ?? [];
      const klaar = alle.filter((h) => h.op <= Date.now());
      if (klaar.length) await client.db.set(herinnerSleutel(guild.id), alle.filter((h) => h.op > Date.now()));
      return klaar;
    });
    for (const h of nu) {
      const lid = await guild.members.fetch(h.wie).catch(() => null);
      if (!lid) continue;
      const bericht = { content: `⏰ <@${h.wie}>, je herinnering${h.wat ? `: ${h.wat}` : ' gaat af!'}`, allowedMentions: { parse: [], users: [h.wie] }, flags: MessageFlags.SuppressEmbeds };
      const kanaal = guild.channels.cache.get(h.kanaal);
      await (kanaal ? kanaal.send(bericht) : Promise.reject(new Error('kanaal weg')))
        .catch(() => lid.send(bericht)).catch((error) => logger.warn(`Herinnering sturen mislukt: ${error.message}`));
    }
  }
}

// groep: in welk vakje van ,help het staat (3 = leuk, 7 = handig)
export const LEUKE_COMMANDOS = {
  afk: { groep: 7, voer: zetAfk, gebruik: ['afk', 'afk reden'], voorbeeld: 'afk even eten', tekst: 'Pingt iemand je, dan zeg ik dat je weg bent. Zodra je weer typt, stopt het.' },
  herinner: { groep: 7, voer: herinner, gebruik: ['herinner tijd tekst', 'herinner lijst', 'herinner wis 1'], voorbeeld: 'herinner 2u huiswerk', tekst: 'Ik ping je op dat moment. Tijd: `30m`, `2u`, `1d` of `1w`.' },
  quote: { groep: 7, voer: quote, gebruik: ['quote'], tekst: 'Antwoord hiermee op een bericht en ik maak er een plaatje van.' },
  ship: { groep: 3, voer: ship, gebruik: ['ship @naam', 'ship @naam1 @naam2'], tekst: 'Hoe goed passen twee mensen bij elkaar?' },
  knuffel: { groep: 3, voer: actie('knuffel'), gebruik: ['knuffel @naam'], tekst: 'Geef iemand een knuffel, met een gif.' },
  slap: { groep: 3, voer: actie('slap'), gebruik: ['slap @naam'], tekst: 'Geef iemand een klap, met een gif.' },
  kus: { groep: 3, voer: actie('kus'), gebruik: ['kus @naam'], tekst: 'Geef iemand een kus, met een gif.' },
  trouw: { groep: 3, voer: trouw, gebruik: ['trouw @naam', 'trouw'], tekst: 'Vraag iemand ten huwelijk, of zie met wie je getrouwd bent.' },
  scheiden: { groep: 3, voer: scheiden, gebruik: ['scheiden'], tekst: 'Stopt je huwelijk.' },
  '8ball': { groep: 3, voer: bal, gebruik: ['8ball vraag'], voorbeeld: '8ball word ik rijk?', tekst: 'Stel een ja/nee-vraag.' },
  rate: { groep: 3, voer: rate, gebruik: ['rate', 'rate @naam'], tekst: 'Geeft iemand een cijfer. Elke dag een nieuw.' },
  wvj: { groep: 3, voer: wvj, gebruik: ['wvj'], tekst: 'Wat heb je liever? Iedereen kan stemmen met de knoppen.' },
  td: { groep: 3, voer: td, gebruik: ['td', 'td truth', 'td dare'], tekst: 'Truth or dare, in het Nederlands.' },
};
export const LEUKE_ALIAS = {
  hug: 'knuffel', kiss: 'kus', klap: 'slap', marry: 'trouw', trouwen: 'trouw', huwelijk: 'trouw', divorce: 'scheiden', scheid: 'scheiden', '8b': '8ball',
  cijfer: 'rate', wyr: 'wvj', truthordare: 'td', tod: 'td', q: 'quote', remind: 'herinner', remindme: 'herinner', herinnering: 'herinner',
};

export const LEUKE_KNOPPEN = [
  { name: 'trouwja', execute: antwoordAanzoek(true) }, { name: 'trouwnee', execute: antwoordAanzoek(false) },
  { name: 'wvj', execute: stem }, { name: 'td', execute: tdKnop },
];
