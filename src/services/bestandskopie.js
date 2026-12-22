// Bewaart tijdelijk een kopie van geplaatste foto's en bestanden, zodat bericht-logs ze na verwijderen kan tonen.
// Discord wist een bestand vaak direct mee met het bericht; achteraf downloaden is dan te laat.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AttachmentBuilder } from 'discord.js';
import { logger } from '../utils/logger.js';

const MAP = join(tmpdir(), 'vandaaro-bestanden');
const MB = 1024 * 1024;
const MAX_BESTAND = 10 * MB; // groter mag een bot niet terugsturen
const MAX_TOTAAL = 300 * MB;
const MAX_LEEFTIJD = 7 * 24 * 60 * 60 * 1000;

const kopieen = new Map(); // bijlage-id -> { klaar: Promise<boolean>, pad, grootte, tijd }, oudste eerst
let totaal = 0;
// Bij een nieuwe start beginnen we leeg, anders blijven oude bestanden zonder lijst achter.
const voorbereid = rm(MAP, { recursive: true, force: true }).then(() => mkdir(MAP, { recursive: true }));

function gooiWeg(id) {
  const kopie = kopieen.get(id);
  if (!kopie) return;
  kopieen.delete(id);
  totaal -= kopie.grootte;
  kopie.klaar.then(() => rm(kopie.pad, { force: true })).catch(() => {});
}

function ruimOp() {
  for (const [id, { tijd }] of kopieen) {
    if (totaal <= MAX_TOTAAL && Date.now() - tijd < MAX_LEEFTIJD) break;
    gooiWeg(id);
  }
}
setInterval(ruimOp, 60 * 60 * 1000).unref();

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`status ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

/** Start het kopiëren van alle bijlagen; de rest van de bot hoeft hier niet op te wachten. */
export function bewaarBijlagen(message) {
  for (const bijlage of message.attachments.values()) {
    if (bijlage.size > MAX_BESTAND || kopieen.has(bijlage.id)) continue;
    const pad = join(MAP, bijlage.id);
    const klaar = voorbereid
      .then(() => download(bijlage.url))
      .then((data) => writeFile(pad, data))
      .then(() => true)
      .catch((error) => { logger.warn(`Kopie van bijlage mislukt: ${error.message}`); return false; });
    kopieen.set(bijlage.id, { klaar, pad, grootte: bijlage.size, tijd: Date.now() });
    totaal += bijlage.size;
  }
  ruimOp();
}

/** Haalt de kopieën op. Geeft groepen die elk in één bericht passen, en de namen die niet lukten. */
export async function haalKopieen(bijlagen) {
  const groepen = [];
  const gemist = [];
  let ruimte = 0;
  for (const bijlage of bijlagen) {
    let data = null;
    const kopie = kopieen.get(bijlage.id);
    if (kopie && await kopie.klaar) data = await readFile(kopie.pad).catch(() => null);
    // Geen kopie, bijvoorbeeld na een herstart: soms heeft Discord het bestand nog heel even.
    if (!data && bijlage.size <= MAX_BESTAND) data = await download(bijlage.url).catch(() => null) ?? await download(bijlage.proxyURL).catch(() => null);
    if (kopie) gooiWeg(bijlage.id);
    if (!data) {
      gemist.push(`${bijlage.name} (${(bijlage.size / MB).toFixed(1)} MB)`);
      continue;
    }
    if (!groepen.length || data.length > ruimte || groepen.at(-1).length >= 10) { groepen.push([]); ruimte = MAX_BESTAND; }
    groepen.at(-1).push(new AttachmentBuilder(data, { name: bijlage.name }));
    ruimte -= data.length;
  }
  return { groepen, gemist };
}

/** Logt verwijderde bestanden. Gebruikt voor losse bijlagen en voor berichten die in één keer zijn opgeruimd. */
export async function logBestanden(message, bijlagen, titel) {
  try {
    const { logEvent } = await import('./loggingService.js');
    const { groepen, gemist } = await haalKopieen(bijlagen);
    const sent = await logEvent({
      client: message.client, guildId: message.guild.id, eventType: 'message.delete', attachments: groepen[0] ?? [],
      data: {
        title: titel, userId: message.author?.id, channelId: message.channel.id,
        lines: [
          `**Van:** ${message.author ? `<@${message.author.id}> (${message.author.tag})` : 'onbekend'}`,
          `**Kanaal:** <#${message.channel.id}>`,
          `**Geplaatst:** <t:${Math.floor(message.createdTimestamp / 1000)}:R>`,
          ...(gemist.length ? [`**Niet bewaard:** ${gemist.join(', ').slice(0, 500)}`] : []),
        ],
      },
    });
    await stuurRest(sent, groepen);
  } catch (error) {
    logger.warn(`Verwijderde bestanden loggen mislukt: ${error.message}`);
  }
}

export async function stuurRest(sent, groepen) {
  if (sent) for (const files of groepen.slice(1)) await sent.reply({ files, allowedMentions: { parse: [], repliedUser: false } });
}
