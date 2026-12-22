// ,s toont het laatst verwijderde bericht en ,es het laatst bewerkte. Alleen in het geheugen, en alleen in hetzelfde kanaal.
import { EmbedBuilder } from 'discord.js';

const BEWAAR = 2 * 60 * 60_000; // na twee uur weg
const MAX = 10; // per kanaal
const weg = new Map();
const bewerkt = new Map();

function zet(lijst, kanaalId, item) {
  lijst.set(kanaalId, [{ ...item, op: Date.now() }, ...(lijst.get(kanaalId) ?? [])].slice(0, MAX));
}
const haal = (lijst, kanaalId) => {
  const over = (lijst.get(kanaalId) ?? []).filter((i) => Date.now() - i.op < BEWAAR);
  if (over.length) lijst.set(kanaalId, over); else lijst.delete(kanaalId);
  return over;
};

// Commando's zijn niet interessant om terug te halen.
const isCommando = (tekst) => /^(,|s\?)\s?[a-z]/i.test(tekst ?? '');

export function onthoudVerwijderd(message) {
  if (!message.author || message.author.bot || message.system || isCommando(message.content)) return;
  if (!message.content && !message.attachments?.size && !message.stickers?.size) return;
  zet(weg, message.channelId, {
    wie: message.author.id, naam: message.member?.displayName ?? message.author.username, foto: message.author.displayAvatarURL?.(),
    tekst: message.content ?? '', bestanden: message.attachments?.size ?? 0, stickers: message.stickers?.size ?? 0,
  });
}

export function onthoudBewerkt(oud, nieuw) {
  if (oud.partial || !oud.content || nieuw.author?.bot || oud.content === nieuw.content || isCommando(oud.content)) return;
  zet(bewerkt, nieuw.channelId, {
    wie: nieuw.author.id, naam: nieuw.member?.displayName ?? nieuw.author.username, foto: nieuw.author.displayAvatarURL?.(),
    tekst: oud.content, nieuw: nieuw.content ?? '', link: nieuw.url,
  });
}

/** Alles van iemand die straf krijgt of een kanaal dat is opgeschoond, hoort niet terug te komen. */
export function wisSnipes(kanaalId) {
  const had = Boolean(weg.get(kanaalId)?.length || bewerkt.get(kanaalId)?.length);
  weg.delete(kanaalId);
  bewerkt.delete(kanaalId);
  return had;
}

function toon(lijst, kanaalId, invoer, leeg) {
  const alles = haal(lijst, kanaalId);
  if (!alles.length) return { content: leeg };
  const nummer = /^\d+$/.test(invoer) ? Number(invoer) : 1;
  if (nummer < 1 || nummer > alles.length) return { content: `Ik heb er hier maar ${alles.length}.` };
  const item = alles[nummer - 1];
  const extra = [
    item.bestanden && `📎 ${item.bestanden} ${item.bestanden === 1 ? 'bestand' : 'bestanden'}`, item.stickers && '🏷️ sticker',
  ].filter(Boolean).join(' · ');
  const embed = new EmbedBuilder().setColor(0x43d17a).setAuthor({ name: item.naam.slice(0, 200), iconURL: item.foto })
    .setDescription([item.tekst.slice(0, 3500), extra && `-# ${extra}`].filter(Boolean).join('\n') || '-').setTimestamp(item.op).setFooter({ text: `${nummer} van ${alles.length}` });
  if (item.nieuw !== undefined) embed.setDescription(`**Eerst**\n${item.tekst.slice(0, 1800)}\n\n**Nu**\n${item.nieuw.slice(0, 1800) || '-'}\n\n[Naar het bericht](${item.link})`);
  return { embeds: [embed] };
}

export const toonSnipe = (message, tekst) => toon(weg, message.channelId, tekst, 'Hier is de laatste twee uur niets verwijderd.');
export const toonBewerkt = (message, tekst) => toon(bewerkt, message.channelId, tekst, 'Hier is de laatste twee uur niets bewerkt.');
