// In chat mogen gifs, maar andere links krijgen er geen voorbeeld. Wie Link Perms heeft of bij de staff hoort, mag alles.
import { PermissionFlagsBits as P } from 'discord.js';
import { staffNiveau } from './staff.js';
import { logger } from '../utils/logger.js';

const GIFSITES = /^(?:[\w-]+\.)*(?:tenor\.com|giphy\.com|klipy\.com|gfycat\.com)$/i;

function isGif(ruw) {
  try {
    const { hostname, pathname } = new URL(ruw);
    return GIFSITES.test(hostname) || /\.gif$/i.test(pathname); // het laatste zijn opgeslagen gifs uit favorieten
  } catch {
    return false;
  }
}

/** true als er een link in staat die geen gif is. Links tussen <> hebben al geen voorbeeld. */
export function heeftAndereLink(content) {
  const links = (content ?? '').replace(/<https?:[^>]*>/gi, ' ').match(/https?:\/\/[^\s<>|)\]]+/gi) ?? [];
  return links.some((link) => !isGif(link));
}

/** Haalt het voorbeeld weg als dat hier niet mag. Geeft true terug als er dus ook geen filmpje bij hoort. */
export async function beperkLinks(message) {
  if (!heeftAndereLink(message.content) || !message.member) return false;
  try {
    const { client, guild, member, channel } = message;
    const stand = await client.db.get(`guild:${guild.id}:stand`, null);
    if (!stand || channel.id !== stand.kanalen?.chat?.id) return false;
    if (member.roles.cache.has(stand.rollen?.link) || await staffNiveau(client, member) > 0) return false;
    if (channel.permissionsFor(guild.members.me)?.has(P.ManageMessages)) await message.suppressEmbeds(true);
    return true;
  } catch (error) {
    logger.warn(`Linkvoorbeeld weghalen mislukt: ${error.message}`);
    return false;
  }
}
