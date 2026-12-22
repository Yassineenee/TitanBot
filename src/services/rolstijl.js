// Glimmende rollen: een kleurverloop of het holografische effect van Discord. Kan alleen zolang de server genoeg boosts heeft.
import { Constants } from 'discord.js';

const { Primary, Secondary, Tertiary } = Constants.HolographicStyle;
const HOLO = [Primary, Secondary, Tertiary]; // Discord staat hiervoor alleen deze drie kleuren toe

export const STIJLEN = {
  // Van donker naar licht, dan is het verloop ook bij korte namen te zien.
  // Staff
  helper: [0x159a8c, 0xa7fff0], moderator: [0x2f6fe0, 0x8fe9ff], senior: [0xd62828, 0xff9f6b], admin: [0xe07b39, 0xffe38f], bot: [0x3a9fd0, 0xa8f1ff],
  // Leden
  lid: [0x1fa055, 0xa8ff8f], booster: [0xc23bd6, 0xffa6f6], ladies: [0xa8618f, 0xffa3dc],
  vip: HOLO, og: [0xc98a00, 0xfff0a0], week: [0xe8590c, 0xff9ec4],
  pic: [0xd08312, 0xffe08a], link: [0x2f6fe0, 0x7ff0ff], vc: [0x7a35e0, 0xdca8ff],
  // Naamkleuren uit het rollenmenu
  Rood: [0xc9202f, 0xff9a94], Oranje: [0xd9661a, 0xffc98a], Geel: [0xd9ab00, 0xfff6a3], Groen: [0x1fa055, 0xb4ff9a],
  Blauw: [0x2b6fd6, 0x9adfff], Paars: [0x7a3fd0, 0xdcb0ff], Turkoois: [0x0d9c86, 0x9dfff0], Bruin: [0x85532f, 0xe3b98f], Wit: [0x9aa5b8, 0xffffff],
};

export const kanGlimmen = (guild) => guild.features.includes('ENHANCED_ROLE_COLORS');

/** De kleuren zoals discord.js ze wil. Zonder genoeg boosts blijft alleen de eerste kleur over. */
export function kleurenVoor(guild, [primaryColor, secondaryColor = null, tertiaryColor = null]) {
  if (kanGlimmen(guild)) return { primaryColor, secondaryColor, tertiaryColor };
  // De eerste holokleur is bijna wit; VIP houdt dan zijn gewone kleur.
  return { primaryColor: tertiaryColor ? 0x22d3ee : primaryColor, secondaryColor: null, tertiaryColor: null };
}
