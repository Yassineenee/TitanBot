// Welkomstbericht met een getekende kaart: avatar, naam en lidnummer.
import { fileURLToPath } from 'node:url';
import { AttachmentBuilder, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, PermissionFlagsBits as P, TextDisplayBuilder } from 'discord.js';
import { HUISKLEUR } from './panelen.js';
import { logger } from '../utils/logger.js';

// Pas laden als er een kaart nodig is: gaat dat mis, dan blijft de rest van de bot werken.
let tekenaar;
export const laadTekenaar = () => {
  tekenaar ??= import('@napi-rs/canvas').then((canvas) => {
    for (const [bestand, naam] of [['Inter-Bold.otf', 'KaartVet'], ['Inter-Medium.otf', 'KaartGewoon']]) {
      canvas.GlobalFonts.registerFromPath(fileURLToPath(new URL(`../utils/${bestand}`, import.meta.url)), naam);
    }
    return canvas;
  });
  return tekenaar;
};

/** Het lettertype kent geen emoji of bijzondere letters; dan gebruiken we de gebruikersnaam. */
export function leesbareNaam(member) {
  const naam = member.displayName.normalize('NFKC').replace(/[^\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{N}\p{M} ._\-!?'&+#*()[\]]/gu, '').replace(/\s+/g, ' ').trim();
  return /[\p{L}\p{N}]/u.test(naam) ? naam : member.user.username;
}

export async function haalAvatar(member) {
  const response = await fetch(member.displayAvatarURL({ extension: 'png', size: 512, forceStatic: true }), { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error(`avatar gaf status ${response.status}`);
  const { loadImage } = await laadTekenaar();
  return loadImage(Buffer.from(await response.arrayBuffer()));
}

export async function tekenKaart({ naam, server, nummer, avatar }) {
  const [w, h] = [1100, 360];
  const { createCanvas } = await laadTekenaar();
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext('2d');
  const accent = `#${HUISKLEUR.toString(16).padStart(6, '0')}`;

  ctx.beginPath();
  ctx.roundRect(0, 0, w, h, 28);
  ctx.clip();
  ctx.fillStyle = '#0d1410';
  ctx.fillRect(0, 0, w, h);
  const gloed = ctx.createRadialGradient(190, h / 2, 40, 190, h / 2, 620);
  gloed.addColorStop(0, 'rgba(67, 209, 122, 0.38)');
  gloed.addColorStop(1, 'rgba(67, 209, 122, 0)');
  ctx.fillStyle = gloed;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(67, 209, 122, 0.13)';
  ctx.lineWidth = 2;
  for (let r = 90; r <= 330; r += 60) {
    ctx.beginPath();
    ctx.arc(w - 20, h + 10, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  const [x, y, straal] = [190, h / 2, 112];
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(x, y, straal + 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, straal, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = '#1a2a20';
  ctx.fillRect(x - straal, y - straal, straal * 2, straal * 2);
  if (avatar) ctx.drawImage(avatar, x - straal, y - straal, straal * 2, straal * 2);
  else {
    ctx.fillStyle = '#ffffff';
    ctx.font = '110px KaartVet';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText([...naam][0].toUpperCase(), x, y + 4);
  }
  ctx.restore();

  const links = 362;
  const breedte = w - links - 50;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = accent;
  ctx.font = '27px KaartGewoon';
  ctx.letterSpacing = '5px';
  ctx.fillText(`WELKOM BIJ ${server.toUpperCase()}`, links, 128, breedte);
  ctx.letterSpacing = '0px';
  ctx.fillStyle = '#ffffff';
  let tekst = naam;
  let grootte = 78;
  const past = () => { ctx.font = `${grootte}px KaartVet`; return ctx.measureText(tekst).width <= breedte; };
  while (!past() && grootte > 44) grootte -= 2;
  while (!past()) tekst = `${[...tekst.replace(/…$/, '')].slice(0, -1).join('')}…`;
  ctx.fillText(tekst, links, 214);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
  ctx.font = '34px KaartGewoon';
  ctx.fillText(`Lid nummer ${nummer}`, links, 272);
  return canvas.encode('png');
}

/** Stuurt het welkomstbericht. Geeft false terug als dat niet lukte. */
export async function stuurWelkom(member, channel, ping = true) {
  try {
    const { guild } = member;
    const magKaart = channel.permissionsFor(guild.members.me)?.has([P.ViewChannel, P.SendMessages, P.AttachFiles]);
    const avatar = magKaart ? await haalAvatar(member).catch((error) => { logger.warn(`Avatar laden mislukt: ${error.message}`); return null; }) : null;
    const kaart = magKaart ? await tekenKaart({ naam: leesbareNaam(member), server: guild.name, nummer: guild.memberCount, avatar })
      .catch((error) => { logger.error('Kaart tekenen mislukt:', error); return null; }) : null;
    const regels = guild.channels.cache.find((c) => c.name.endsWith('・regels'));
    const container = new ContainerBuilder().setAccentColor(HUISKLEUR).addTextDisplayComponents(new TextDisplayBuilder().setContent(
      `### Welkom, <@${member.id}>!\n-# Je bent lid ${guild.memberCount}.${regels ? ` Kijk even in <#${regels.id}>.` : ''}`,
    ));
    if (kaart) container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL('attachment://welkom.png').setDescription(`Welkomstkaart van ${leesbareNaam(member)}`)));
    await channel.send({
      flags: MessageFlags.IsComponentsV2, components: [container],
      files: kaart ? [new AttachmentBuilder(kaart, { name: 'welkom.png' })] : [],
      allowedMentions: { users: ping ? [member.id] : [] },
    });
    return true;
  } catch (error) {
    logger.error('Welkomstkaart mislukt:', error);
    return false;
  }
}
