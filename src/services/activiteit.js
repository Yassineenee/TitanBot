// Telt per dag hoeveel iemand typt en praat, en tekent daar een kaart van. Er wordt geen inhoud van berichten bewaard.
import { AttachmentBuilder, ChannelType, EmbedBuilder, PermissionFlagsBits as P } from 'discord.js';
import { haalAvatar, laadTekenaar, leesbareNaam } from './welkomstkaart.js';
import { logger } from '../utils/logger.js';

const DAGEN = 14;
const BEWAREN = 35; // dagen in de database
const TIK = 30_000;
const EIGEN = 'eigen'; // alle tijdelijke spraakkanalen samen
const DAG = 86_400_000;

const datum = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' });
export const dagVan = (tijd) => datum.format(tijd);
const laatsteDagen = (aantal) => {
  const vandaag = Date.parse(`${dagVan(Date.now())}T12:00:00Z`);
  return Array.from({ length: aantal }, (_, i) => new Date(vandaag - (aantal - 1 - i) * DAG).toISOString().slice(0, 10));
};
const sleutel = (guildId, dag) => `guild:${guildId}:activiteit:${dag}`;

let buffer = new Map(); // "server|dag" -> { lid: { b: { kanaal: aantal }, s: { kanaal: seconden } } }

function tel(guildId, dag, userId, soort, kanaal, erbij) {
  const plek = `${guildId}|${dag}`;
  if (!buffer.has(plek)) buffer.set(plek, {});
  const lid = (buffer.get(plek)[userId] ??= {});
  const per = (lid[soort] ??= {});
  per[kanaal] = (per[kanaal] ?? 0) + erbij;
}

function voegSamen(doel, bron) {
  for (const [lid, soorten] of Object.entries(bron ?? {})) {
    for (const [soort, kanalen] of Object.entries(soorten)) {
      const per = ((doel[lid] ??= {})[soort] ??= {});
      for (const [kanaal, aantal] of Object.entries(kanalen)) per[kanaal] = (per[kanaal] ?? 0) + aantal;
    }
  }
  return doel;
}

export function telBericht(message) {
  tel(message.guild.id, dagVan(message.createdTimestamp), message.author.id, 'b', message.channel.isThread() ? message.channel.parentId : message.channel.id, 1);
}

let vorigeTik = Date.now();
function telSpraak(client) {
  const nu = Date.now();
  const seconden = Math.min(Math.round((nu - vorigeTik) / 1000), 120);
  vorigeTik = nu;
  for (const guild of client.guilds.cache.values()) {
    for (const stand of guild.voiceStates.cache.values()) {
      if (!stand.channelId || stand.channelId === guild.afkChannelId || !stand.member || stand.member.user.bot) continue;
      const vast = !stand.channel || stand.channel.name.includes('・');
      tel(guild.id, dagVan(nu), stand.id, 's', vast ? stand.channelId : EIGEN, seconden);
    }
  }
}

let bezig = Promise.resolve();
export function bewaarActiviteit(client) {
  bezig = bezig.then(async () => {
    const weg = buffer;
    buffer = new Map();
    for (const [plek, tellingen] of weg) {
      const [guildId, dag] = plek.split('|');
      try {
        await client.db.set(sleutel(guildId, dag), voegSamen(await client.db.get(sleutel(guildId, dag), {}) ?? {}, tellingen));
      } catch (error) {
        logger.warn(`Activiteit bewaren mislukt: ${error.message}`);
        buffer.set(plek, voegSamen(buffer.get(plek) ?? {}, tellingen)); // volgende keer opnieuw
      }
    }
  });
  return bezig;
}

export async function stopActiviteit(client) {
  telSpraak(client);
  await bewaarActiviteit(client);
}

/** Eenmalig: haal de berichten op die er al stonden, zodat de kaart niet leeg begint. */
async function haalOudeBerichten(client, guild, tot) {
  const klaar = `guild:${guild.id}:activiteitgevuld`;
  if (await client.db.get(klaar, null)) return;
  await client.db.set(klaar, { op: tot });
  const vanaf = tot - DAGEN * DAG;
  let aantal = 0;
  for (const channel of guild.channels.cache.filter((c) => c.type === ChannelType.GuildText).values()) {
    if (!channel.permissionsFor(guild.members.me)?.has([P.ViewChannel, P.ReadMessageHistory])) continue;
    let before;
    for (let ronde = 0; ronde < 50; ronde++) {
      const stuk = await channel.messages.fetch({ limit: 100, before, cache: false }).catch(() => null);
      if (!stuk?.size) break;
      for (const m of stuk.values()) {
        if (m.author.bot || m.system || m.createdTimestamp < vanaf || m.createdTimestamp >= tot) continue;
        tel(guild.id, dagVan(m.createdTimestamp), m.author.id, 'b', channel.id, 1);
        aantal++;
      }
      before = stuk.last().id;
      if (stuk.size < 100 || stuk.last().createdTimestamp < vanaf) break;
    }
  }
  await bewaarActiviteit(client);
  logger.info(`Activiteit: ${aantal} eerdere berichten geteld in ${guild.name}`);
}

async function ruimOp(client) {
  for (const guild of client.guilds.cache.values()) {
    for (let i = BEWAREN; i < BEWAREN + 7; i++) await client.db.delete(sleutel(guild.id, dagVan(Date.now() - i * DAG))).catch(() => {});
  }
}

export function startActiviteit(client) {
  const start = Date.now();
  vorigeTik = start;
  let ronde = 0;
  setInterval(() => {
    try { telSpraak(client); } catch (error) { logger.warn(`Spraak tellen mislukt: ${error.message}`); }
    if (++ronde % 2 === 0) bewaarActiviteit(client);
    if (ronde % 2880 === 0) ruimOp(client).catch(() => {});
  }, TIK).unref();
  (async () => { for (const guild of client.guilds.cache.values()) await haalOudeBerichten(client, guild, start); })()
    .catch((error) => logger.warn(`Eerdere berichten tellen mislukt: ${error.message}`));
}

// ---- Uitlezen ----

async function leesDagen(client, guildId, dagen = laatsteDagen(DAGEN)) {
  const uit = await Promise.all(dagen.map(async (dag) => voegSamen(structuredClone(await client.db.get(sleutel(guildId, dag), {}) ?? {}), buffer.get(`${guildId}|${dag}`))));
  return { dagen, uit };
}

const optel = (kanalen) => Object.values(kanalen ?? {}).reduce((a, b) => a + b, 0);

function ranglijst(uit, soort) {
  const totaal = {};
  for (const dag of uit) for (const [lid, s] of Object.entries(dag)) if (s[soort]) totaal[lid] = (totaal[lid] ?? 0) + optel(s[soort]);
  return Object.entries(totaal).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
}

export function duur(seconden) {
  const min = Math.round(seconden / 60);
  if (min < 60) return `${min} min`;
  return `${(min / 60).toFixed(min < 6000 ? 1 : 0).replace('.', ',')} uur`;
}
const getal = (n) => n.toLocaleString('nl-NL');

export async function verzamel(client, member) {
  const { guild } = member;
  const { dagen, uit } = await leesDagen(client, guild.id);
  const perDag = (soort) => uit.map((dag) => optel(dag[member.id]?.[soort]));
  const top = (soort) => {
    const totaal = {};
    for (const dag of uit) for (const [k, n] of Object.entries(dag[member.id]?.[soort] ?? {})) totaal[k] = (totaal[k] ?? 0) + n;
    return Object.entries(totaal).sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([id, n]) => [id === EIGEN ? 'eigen kanalen' : guild.channels.cache.get(id)?.name.split('・').at(-1) ?? 'verwijderd kanaal', n]);
  };
  const plek = (soort) => { const i = ranglijst(uit, soort).findIndex(([id]) => id === member.id); return i < 0 ? null : i + 1; };
  return { dagen, berichten: perDag('b'), spraak: perDag('s'), topTekst: top('b'), topSpraak: top('s'), plekBerichten: plek('b'), plekSpraak: plek('s') };
}

const GROEN = '#43d17a';
const PAARS = '#a78bfa';

export async function tekenActiviteit({ naam, server, avatar, sinds, gemaakt, data }) {
  const [w, h] = [1200, 760];
  const { createCanvas } = await laadTekenaar();
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext('2d');
  const vlak = (x, y, b, hh, kleur = 'rgba(255,255,255,0.055)', r = 18) => { ctx.fillStyle = kleur; ctx.beginPath(); ctx.roundRect(x, y, b, hh, r); ctx.fill(); };
  const schrijf = (tekst, x, y, { maat = 24, vet = false, kleur = '#ffffff', lijn = 'left', max } = {}) => {
    ctx.font = `${maat}px ${vet ? 'KaartVet' : 'KaartGewoon'}`; ctx.fillStyle = kleur; ctx.textAlign = lijn; ctx.textBaseline = 'alphabetic';
    let t = String(tekst);
    if (max) while (t.length > 2 && ctx.measureText(t).width > max) t = `${[...t.replace(/…$/, '')].slice(0, -1).join('')}…`;
    ctx.fillText(t, x, y);
  };
  const GRIJS = 'rgba(255,255,255,0.62)';

  ctx.beginPath(); ctx.roundRect(0, 0, w, h, 30); ctx.clip();
  ctx.fillStyle = '#0d1410'; ctx.fillRect(0, 0, w, h);
  const gloed = ctx.createRadialGradient(110, 90, 20, 110, 90, 700);
  gloed.addColorStop(0, 'rgba(67,209,122,0.28)'); gloed.addColorStop(1, 'rgba(67,209,122,0)');
  ctx.fillStyle = gloed; ctx.fillRect(0, 0, w, h);

  // Kop
  ctx.save(); ctx.beginPath(); ctx.arc(100, 96, 56, 0, Math.PI * 2); ctx.clip();
  ctx.fillStyle = '#1a2a20'; ctx.fillRect(44, 40, 112, 112);
  if (avatar) ctx.drawImage(avatar, 44, 40, 112, 112);
  else schrijf([...naam][0].toUpperCase(), 100, 116, { maat: 56, vet: true, lijn: 'center' });
  ctx.restore();
  ctx.strokeStyle = GROEN; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(100, 96, 58, 0, Math.PI * 2); ctx.stroke();
  schrijf(naam, 182, 92, { maat: 46, vet: true, max: 540 });
  schrijf(`${server} · laatste 14 dagen`, 182, 130, { maat: 24, kleur: GRIJS, max: 540 });
  for (const [i, [label, waarde]] of [['Account gemaakt', gemaakt], ['Lid sinds', sinds]].entries()) {
    vlak(752 + i * 210, 52, 196, 88);
    schrijf(label, 770 + i * 210, 86, { maat: 20, kleur: GRIJS });
    schrijf(waarde, 770 + i * 210, 121, { maat: 25, vet: true, max: 165 });
  }

  // Drie blokken met cijfers
  const som = (rij, n) => rij.slice(-n).reduce((a, b) => a + b, 0);
  const blok = (x, titel, kleur, rijen) => {
    vlak(x, 176, 362, 212);
    ctx.fillStyle = kleur; ctx.beginPath(); ctx.roundRect(x + 22, 200, 8, 24, 4); ctx.fill();
    schrijf(titel, x + 42, 221, { maat: 25, vet: true });
    rijen.forEach(([label, waarde], i) => {
      schrijf(label, x + 22, 274 + i * 44, { maat: 22, kleur: GRIJS, max: 180 });
      schrijf(waarde, x + 340, 274 + i * 44, { maat: 25, vet: true, lijn: 'right', max: 180 });
    });
  };
  blok(38, 'Berichten', GROEN, [['Vandaag', getal(som(data.berichten, 1))], ['7 dagen', getal(som(data.berichten, 7))], ['14 dagen', getal(som(data.berichten, 14))]]);
  blok(419, 'Spraak', PAARS, [['Vandaag', duur(som(data.spraak, 1))], ['7 dagen', duur(som(data.spraak, 7))], ['14 dagen', duur(som(data.spraak, 14))]]);
  const actief = data.berichten.filter((n, i) => n || data.spraak[i]).length;
  blok(800, 'Plek in de server', '#facc15', [['Berichten', data.plekBerichten ? `#${data.plekBerichten}` : '-'], ['Spraak', data.plekSpraak ? `#${data.plekSpraak}` : '-'], ['Dagen actief', `${actief} van 14`]]);

  // Topkanalen
  const top = (y, titel, kleur, rijen, maak) => {
    vlak(38, y, 362, 154);
    schrijf(titel, 60, y + 36, { maat: 21, vet: true, kleur });
    if (!rijen.length) schrijf('Nog niets', 60, y + 74, { maat: 21, kleur: GRIJS });
    rijen.forEach(([kanaal, n], i) => {
      schrijf(kanaal, 60, y + 72 + i * 32, { maat: 21, max: 190 });
      schrijf(maak(n), 378, y + 72 + i * 32, { maat: 21, vet: true, lijn: 'right' });
    });
  };
  top(406, 'Typt het meest in', GROEN, data.topTekst, getal);
  top(576, 'Praat het meest in', PAARS, data.topSpraak, duur);

  // Grafiek
  vlak(419, 406, 743, 324);
  const [gx, gy, gb, gh] = [448, 470, 686, 206];
  schrijf('Per dag', 448, 443, { maat: 21, vet: true });
  for (const [i, [label, kleur]] of [['Spraak', PAARS], ['Berichten', GROEN]].entries()) {
    const x = 1134 - i * 118;
    schrijf(label, x, 443, { maat: 19, kleur: GRIJS, lijn: 'right' });
    const b = ctx.measureText(label).width;
    ctx.fillStyle = kleur; ctx.beginPath(); ctx.arc(x - b - 14, 437, 6, 0, Math.PI * 2); ctx.fill();
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.08)'; ctx.lineWidth = 1;
  for (let i = 0; i <= 3; i++) { ctx.beginPath(); ctx.moveTo(gx, gy + (gh / 3) * i); ctx.lineTo(gx + gb, gy + (gh / 3) * i); ctx.stroke(); }
  const stap = gb / DAGEN;
  const maxB = Math.max(1, ...data.berichten);
  const maxS = Math.max(1, ...data.spraak);
  data.dagen.forEach((dag, i) => {
    const x = gx + stap * i;
    const staaf = (waarde, max, dx, kleur) => {
      if (!waarde) return;
      const hoog = Math.max(5, (waarde / max) * (gh - 8));
      ctx.fillStyle = kleur; ctx.beginPath(); ctx.roundRect(x + dx, gy + gh - hoog, 15, hoog, [5, 5, 0, 0]); ctx.fill();
    };
    staaf(data.berichten[i], maxB, stap / 2 - 17, GROEN);
    staaf(data.spraak[i], maxS, stap / 2 + 2, PAARS);
    if (i % 2 === 1) schrijf(`${Number(dag.slice(8))}-${Number(dag.slice(5, 7))}`, x + stap / 2, gy + gh + 30, { maat: 18, kleur: GRIJS, lijn: 'center' });
  });
  return canvas.encode('png');
}

const kort = (tijd) => new Intl.DateTimeFormat('nl-NL', { timeZone: 'Europe/Amsterdam', day: 'numeric', month: 'short', year: 'numeric' }).format(tijd);

/** ,me of S?me: kaart met de activiteit van iemand. */
export async function mijnKaart(client, member) {
  const data = await verzamel(client, member);
  const avatar = await haalAvatar(member).catch(() => null);
  const png = await tekenActiviteit({
    naam: leesbareNaam(member), server: member.guild.name, avatar, data, sinds: member.joinedTimestamp ? kort(member.joinedTimestamp) : '-', gemaakt: kort(member.user.createdTimestamp),
  });
  return { files: [new AttachmentBuilder(png, { name: 'activiteit.png', description: `Activiteit van ${leesbareNaam(member)} in de laatste 14 dagen` })] };
}

/** ,actief of S?top: wie typt en praat het meest. */
export async function topActief(client, guild) {
  const { uit } = await leesDagen(client, guild.id);
  const lijst = (soort, maak) => ranglijst(uit, soort).filter(([id]) => guild.members.cache.has(id)).slice(0, 10)
    .map(([id, n], i) => `**${i + 1}.** <@${id}> - ${maak(n)}`).join('\n') || 'Nog niemand';
  return { embeds: [new EmbedBuilder().setColor(0x43d17a).setTitle('Meest actief in 14 dagen').addFields(
    { name: '💬 Berichten', value: lijst('b', getal), inline: true }, { name: '🔊 Spraak', value: lijst('s', duur), inline: true },
  )] };
}

/** De beste typer en prater van de zeven dagen voor de uitslag (maandag tot en met zondag). */
export async function besteVanWeek(client, guild, maandag) {
  const start = Date.parse(`${maandag}T12:00:00Z`);
  const dagen = Array.from({ length: 7 }, (_, i) => new Date(start - (7 - i) * DAG).toISOString().slice(0, 10));
  const { uit } = await leesDagen(client, guild.id, dagen);
  const eerste = (soort) => ranglijst(uit, soort).find(([id]) => guild.members.cache.has(id)) ?? null;
  return { typt: eerste('b'), praat: eerste('s') };
}
