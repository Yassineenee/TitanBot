// Zet links van sociale media om, zodat het filmpje in Discord zelf afspeelt.
import { PermissionFlagsBits as P } from 'discord.js';
import { logger } from '../utils/logger.js';

// Deze diensten zijn van anderen en stoppen soms. Werkt er een niet meer, pas dan alleen het domein aan.
const SITES = [
  { naam: 'TikTok', host: /^(?:(?:www|m)\.)?tiktok\.com$/, pad: /^\/(?:@[\w.-]+\/(?:video|photo)\/\d+|t\/\w+)/, naar: 'tnktok.com' },
  { naam: 'TikTok', host: /^(?:vm|vt)\.tiktok\.com$/, pad: /^\/\w+/, naar: 'vm.tnktok.com' },
  { naam: 'Instagram', host: /^(?:www\.)?instagram\.com$/, pad: /^\/(?:[\w.]+\/)?(?:p|reels?|tv)\/[\w-]+/, naar: 'uuinstagram.com' },
  { naam: 'X', host: /^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/, pad: /^\/\w+\/status\/\d+/, naar: 'fxtwitter.com' },
  { naam: 'Reddit', host: /^(?:(?:www|old|new)\.)?reddit\.com$/, pad: /^\/(?:r|user|u)\/[\w-]+\/(?:comments|s)\/\w+(?:\/[^/?#\s]*)?/, naar: 'vxreddit.com' },
  { naam: 'Facebook', host: /^(?:(?:www|m|web)\.)?facebook\.com$/, pad: /^\/(?:reel\/\d+|share\/(?:r|v)\/\w+|[\w.]+\/videos\/(?:[^/?#\s]+\/)?\d+|watch\/?$)/, naar: 'facebed.com', query: ['v'] },
];

/** Geeft per herkende link { naam, url }. Links tussen <> of in ||spoilers|| laten we met rust. */
export function vindFilmpjes(content) {
  const schoon = content.replace(/\|\|[\s\S]*?\|\|/g, ' ').replace(/<https?:[^>]*>/g, ' ');
  const gevonden = new Map();
  for (const [ruw] of schoon.matchAll(/https?:\/\/[^\s<>|)\]]+/g)) {
    let link;
    try { link = new URL(ruw); } catch { continue; }
    const site = SITES.find(({ host, pad }) => host.test(link.hostname) && pad.test(link.pathname));
    if (!site) continue;
    const zoek = new URLSearchParams((site.query ?? []).filter((key) => link.searchParams.has(key)).map((key) => [key, link.searchParams.get(key)]));
    if (/^\/watch\/?$/.test(link.pathname) && !zoek.has('v')) continue;
    // Volgcodes achter het vraagteken gaan eraf.
    const url = `https://${site.naar}${link.pathname.match(site.pad)[0]}${zoek.size ? `?${zoek}` : ''}`;
    gevonden.set(url, { naam: site.naam, url });
  }
  return [...gevonden.values()].slice(0, 3);
}

export async function toonFilmpjes(message, wachttijd = 7000) {
  const links = vindFilmpjes(message.content);
  if (!links.length) return;
  const { channel, guild, member } = message;
  // Wie hier geen links met beeld mag plaatsen (zoals in chat), krijgt ook geen filmpje.
  if (!member || !channel.permissionsFor(member)?.has(P.EmbedLinks)) return;
  const eigen = channel.permissionsFor(guild.members.me);
  if (!eigen?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks, P.ReadMessageHistory])) return;
  try {
    const antwoord = await message.reply({
      content: links.map(({ naam, url }) => `[🎬 ${naam}](${url})`).join(' '),
      allowedMentions: { parse: [], repliedUser: false },
    });
    await new Promise((resolve) => { setTimeout(resolve, wachttijd); });
    const nu = await channel.messages.fetch({ message: antwoord.id, force: true });
    if (!nu.embeds.length) {
      await antwoord.delete(); // de dienst gaf geen beeld, dus de gewone link is beter
      logger.warn(`Geen beeld voor ${links.map(({ url }) => url).join(', ')}`);
    } else if (eigen.has(P.ManageMessages)) {
      await message.suppressEmbeds(true);
    }
  } catch (error) {
    logger.warn(`Filmpje tonen mislukt: ${error.message}`);
  }
}
