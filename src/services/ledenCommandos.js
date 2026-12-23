// Commando's voor iedereen die alleen met een komma (of S?) werken.
import { LEUKE_ALIAS, LEUKE_COMMANDOS } from './leuk.js';
import { mijnKaart, topActief } from './activiteit.js';
import { toonBewerkt, toonSnipe } from './snipe.js';
import { zoekLid } from './staff.js';
import { toonUitnodigingen, topUitnodigingen } from './uitnodigingen.js';
import { checkRateLimit } from '../utils/rateLimiter.js';
import { logger } from '../utils/logger.js';

async function wie(message, tekst) {
  if (!tekst) return message.member;
  const id = await zoekLid(message.guild, tekst.split(/\s+/)[0]) ?? await zoekLid(message.guild, tekst);
  return id ? message.guild.members.cache.get(id) ?? null : null;
}
const ONBEKEND = { content: 'Ik kan die persoon niet vinden. Vermeld iemand met een @.' };

export const LEDEN_COMMANDOS = {
  ...LEUKE_COMMANDOS,
  me: {
    gebruik: ['me', 'me @naam'], tekst: 'Laat zien hoeveel iemand typt en praat in de laatste 14 dagen. `S?me` werkt ook.',
    voer: async (message, client, tekst) => { const lid = await wie(message, tekst); return lid ? mijnKaart(client, lid) : ONBEKEND; },
  },
  actief: { gebruik: ['actief'], tekst: 'De 10 leden die het meest typen en praten in 14 dagen. `S?top` werkt ook.', voer: (message, client) => topActief(client, message.guild) },
  snipe: { gebruik: ['s', 's 2'], tekst: 'Laat het laatst verwijderde bericht in dit kanaal zien, of eentje daarvoor.', voer: async (message, client, tekst) => toonSnipe(message, tekst) },
  editsnipe: { gebruik: ['es', 'es 2'], tekst: 'Laat zien wat er stond voordat iemand een bericht bewerkte.', voer: async (message, client, tekst) => toonBewerkt(message, tekst) },
  invites: {
    gebruik: ['invites', 'invites @naam', 'invites top'], tekst: 'Hoeveel leden iemand heeft uitgenodigd, of wie de meeste heeft.',
    voer: async (message, client, tekst) => {
      if (/^(top|lijst)$/i.test(tekst)) return topUitnodigingen(client, message.guild);
      const lid = await wie(message, tekst);
      return lid ? toonUitnodigingen(client, message.guild, lid) : ONBEKEND;
    },
  },
};
export const LEDEN_ALIAS = { ...LEUKE_ALIAS, s: 'snipe', es: 'editsnipe', activiteit: 'me', uitnodigingen: 'invites', invite: 'invites' };

export async function voerLedenCommando(message, client, naam, tekst) {
  if (!await checkRateLimit(`${message.author.id}:kaart`, 4, 20_000)) return { content: 'Rustig aan, probeer het over een paar seconden nog eens.' };
  try {
    return await LEDEN_COMMANDOS[naam].voer(message, client, tekst);
  } catch (error) {
    logger.error(`,${naam} mislukt:`, error);
    return { content: 'Dat is niet gelukt. Probeer het later nog eens.' };
  }
}
