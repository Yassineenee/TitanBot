// Glimmende rollen: een kleurverloop of het holografische effect van Discord. Kan alleen als dat bij Serverboosts aan staat.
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

// Eén gewone kleur, voor als het effect uit staat.
const EFFEN = {
  helper: 0x2dd4bf, moderator: 0x3498db, senior: 0xe67e22, admin: 0xe11d48, bot: 0x3498db,
  lid: 0x2ecc71, booster: 0xf47fff, ladies: 0xf5a3d0, vip: 0x22d3ee, og: 0xfacc15, week: 0xf97316,
  pic: 0xf5a623, link: 0x3aa6ff, vc: 0xa259ff,
  Rood: 0xed4245, Oranje: 0xf0883e, Geel: 0xf7e25b, Groen: 0x57f287, Blauw: 0x3498db, Paars: 0x9b59b6, Turkoois: 0x1abc9c, Bruin: 0xa0714f, Wit: 0xf5f5f5,
};

// Dit zet een beheerder aan bij Serverboosts > Verbeterde rolstijlen. Het kost 3 boosts die niet in een level zitten.
export const kanGlimmen = (guild) => guild.features.includes('ENHANCED_ROLE_COLORS');

/** De kleuren zoals discord.js ze wil. Staat het effect uit, dan blijft er één kleur over. */
export function kleurenVoor(guild, [primaryColor, secondaryColor = null, tertiaryColor = null]) {
  if (kanGlimmen(guild)) return { primaryColor, secondaryColor, tertiaryColor };
  return { primaryColor, secondaryColor: null, tertiaryColor: null };
}

export const rolKleuren = (guild, sleutel) => kleurenVoor(guild, kanGlimmen(guild) ? STIJLEN[sleutel] : [EFFEN[sleutel]]);
