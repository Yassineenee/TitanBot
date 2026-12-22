// Nederlandse laag: vertaalt alle uitgaande tekst van de bot vlak voor die naar Discord gaat.
// De teksten zelf staan in nl-teksten.json.
import { readFileSync } from 'node:fs';
import { Embed } from 'discord.js';
import { botConfig } from './config/bot.js';
import { COUNTER_TYPE_CONFIG } from './services/serverstatsService.js';

const TEXTS = JSON.parse(readFileSync(new URL('./nl-teksten.json', import.meta.url), 'utf8'));
const EMOJI = /[\p{Extended_Pictographic}\uFE0F]/gu;
const PREFIX = /^(?:[\p{Extended_Pictographic}\uFE0F\u200D\s•>]|-#\s)+/u;
const HOLE = /\$\{\}/g;

// De bot haalt soms emoji's uit teksten; daarom vergelijken we ook zonder emoji's.
const norm = (text) => text.replace(EMOJI, '').replace(/[ \t]+/g, ' ').replace(PREFIX, '').trim();
const letters = (text) => (text.replace(HOLE, '').match(/\p{L}/gu) ?? []).length;
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const exact = new Map();
const exactNorm = new Map();
const patterns = [];

for (const [en, nl] of Object.entries(TEXTS)) {
  if (!en.includes('${}')) {
    exact.set(en, nl);
    if (!exactNorm.has(norm(en))) exactNorm.set(norm(en), norm(nl));
    continue;
  }
  const source = norm(en);
  patterns.push({
    regex: new RegExp(`^${source.split('${}').map(escape).join('([^\\n]*?)')}$`, 'u'),
    nl: norm(nl),
    weight: letters(source),
  });
}
patterns.sort((a, b) => b.weight - a.weight);

function fill(template, values, depth) {
  let next = 0;
  return template.replace(/\$\{(\d*)\}/g, (_, index) => {
    const value = values[index ? Number(index) - 1 : next++] ?? '';
    return translateLine(value, { depth: depth + 1 });
  });
}

function lookup(text, { depth = 0, minLetters = 0 } = {}) {
  if (letters(text) < minLetters) return null;
  if (exact.has(text)) return exact.get(text);
  const prefix = text.match(PREFIX)?.[0] ?? '';
  const core = norm(text);
  if (!core) return null;
  if (exactNorm.has(core)) return prefix + exactNorm.get(core);
  if (depth > 2) return null;
  for (const { regex, nl, weight } of patterns) {
    if (weight < (depth ? 2 : 4)) break;
    const match = core.match(regex);
    if (match) return prefix + fill(nl, match.slice(1), depth);
  }
  return null;
}

function translateLine(line, options = {}) {
  if (!/\p{L}{2}/u.test(line)) return line;
  const [, before, text, after] = line.match(/^(\s*)([\s\S]*?)(\s*)$/);
  // Logregels met meerdere onderdelen, zoals "**Reden:** x • **Zaaknummer:** #4".
  if (text.includes(' • **')) {
    return before + text.split(' • ').map((part) => translateLine(part, options)).join(' • ') + after;
  }
  // Meerdere zinnen op één regel: eerst per zin, als elke zin bekend is.
  const sentences = text.split(/(?<=[.!?])\s*(?=(?:\*\*)?\p{Lu})/u);
  const perSentence = sentences.length > 1
    ? sentences.map((part) => lookup(part, { ...options, minLetters: 8 }))
    : [];
  if (perSentence.length && perSentence.every((part) => part !== null)) {
    return exact.get(text) ?? before + perSentence.join(' ') + after;
  }
  const whole = lookup(text, options);
  if (whole !== null) return before + whole + after;

  // Vetgedrukte labels zoals "**Reden:** tekst".
  const label = text.match(/^((?:>\s*)?)\*\*([^*\n]+?)(:?)\*\*(:?)(\s+[^\n]*)?$/u);
  if (label) {
    const [, quote, name, colon, outer, rest = ''] = label;
    const translated = lookup(name, options);
    if (translated !== null) {
      return `${before}${quote}**${translated}${colon}**${outer}${translateLine(rest, options)}${after}`;
    }
  }
  if (perSentence.some((part) => part !== null)) {
    return before + perSentence.map((part, i) => part ?? sentences[i]).join(' ') + after;
  }
  return line;
}

export function vertaal(text, options = {}) {
  if (typeof text !== 'string' || !text) return text;
  if (!text.includes('\n')) return translateLine(text, options);
  if (exact.has(text)) return exact.get(text);
  // Tekst in codeblokken blijft zoals die is.
  let code = false;
  return text.split('\n').map((line) => {
    if (line.trim().startsWith('```')) code = !code;
    return code ? line : translateLine(line, options);
  }).join('\n');
}

const clamp = (text, max) => (typeof text === 'string' && text.length > max ? `${text.slice(0, max - 1)}…` : text);
const set = (object, key, max, options) => {
  if (typeof object?.[key] === 'string') object[key] = clamp(vertaal(object[key], options), max);
};

function translateEmbed(source) {
  const embed = structuredClone(typeof source?.toJSON === 'function' ? source.toJSON() : source);
  set(embed, 'title', 256);
  set(embed, 'description', 4096);
  set(embed.footer, 'text', 2048);
  set(embed.author, 'name', 256);
  for (const field of embed.fields ?? []) {
    set(field, 'name', 256);
    set(field, 'value', 1024);
  }
  return embed;
}

function translateComponent(source, inModal) {
  const component = structuredClone(typeof source?.toJSON === 'function' ? source.toJSON() : source);
  const walk = (item) => {
    set(item, 'label', inModal ? 45 : 80);
    set(item, 'description', 100);
    set(item, 'placeholder', item.type === 4 ? 100 : 150);
    if (item.type === 10) set(item, 'content', 4000);
    for (const option of item.options ?? []) {
      set(option, 'label', 100);
      set(option, 'description', 100);
    }
    (item.components ?? []).forEach(walk);
    if (item.component) walk(item.component);
    if (item.accessory) walk(item.accessory);
  };
  walk(component);
  return component;
}

function translateMessage(source) {
  const message = { ...source };
  // Korte losse woorden in gewone berichten kunnen van een gebruiker komen (/say), die blijven staan.
  if (typeof message.content === 'string') set(message, 'content', 2000, { minLetters: 10 });
  if (Array.isArray(message.embeds)) message.embeds = message.embeds.map(translateEmbed);
  const modal = typeof message.custom_id === 'string' && typeof message.title === 'string';
  if (modal) set(message, 'title', 45);
  if (Array.isArray(message.components)) message.components = message.components.map((c) => translateComponent(c, modal));
  if (message.data && typeof message.data === 'object') message.data = translateMessage(message.data);
  return message;
}

export function vertaalCommando(command) {
  const copy = { ...command };
  set(copy, 'description', 100);
  if (copy.options) copy.options = copy.options.map(vertaalCommando);
  if (copy.choices) {
    copy.choices = copy.choices.map((choice) => {
      const translated = { ...choice };
      set(translated, 'name', 100);
      return translated;
    });
  }
  return copy;
}

export function vertaalVerzoek(route, body) {
  if (!body || typeof body !== 'object') return body;
  if (/^\/applications\/\d+\/(guilds\/\d+\/)?commands/.test(route)) {
    return Array.isArray(body) ? body.map(vertaalCommando) : vertaalCommando(body);
  }
  if (/^\/(channels\/\d+\/messages|interactions|webhooks)/.test(route)) return translateMessage(body);
  return body;
}

// De bot herkent enkele eigen berichten aan hun Engelse titel of veldnaam.
// Bij het teruglezen zetten we precies die teksten terug.
const reverse = (names) => new Map(names.map((en) => [norm(vertaal(en)), en]));
const TITLES = reverse(['Ticket Claimed', 'Ticket Unclaimed', 'Ticket Closed', '📋 Event Categories', '🔇 Log Ignore Filters']);
const FIELDS = reverse(['Claimed By', 'Available Roles']);

function patchReading() {
  const title = Object.getOwnPropertyDescriptor(Embed.prototype, 'title').get;
  const fields = Object.getOwnPropertyDescriptor(Embed.prototype, 'fields').get;
  Object.defineProperty(Embed.prototype, 'title', {
    configurable: true,
    get() {
      const value = title.call(this);
      return value ? TITLES.get(norm(value)) ?? value : value;
    },
  });
  Object.defineProperty(Embed.prototype, 'fields', {
    configurable: true,
    get() {
      const value = fields.call(this);
      for (const field of value) field.name = FIELDS.get(norm(field.name)) ?? field.name;
      return value;
    },
  });
}

export const BOOST_PREFIX = '💜・Boosts:';

async function updateBoosts(client) {
  for (const guild of client.guilds.cache.values()) {
    const channel = guild.channels.cache.find((c) => c.name.startsWith(BOOST_PREFIX));
    const name = `${BOOST_PREFIX} ${guild.premiumSubscriptionCount ?? 0}`;
    if (channel && channel.name !== name) await channel.setName(name).catch(() => {});
  }
}

export function activeerNederlands(client) {
  patchReading();
  const request = client.rest.request.bind(client.rest);
  client.rest.request = (options) => {
    let body = options.body;
    try {
      body = vertaalVerzoek(options.fullRoute, options.body);
    } catch (error) {
      console.error('Vertalen mislukt, bericht gaat onvertaald door:', error);
    }
    return request({ ...options, body });
  };

  botConfig.presence.activities[0].state = 'Typ /help voor hulp';
  if (botConfig.counters?.defaults) botConfig.counters.defaults.channelName = '{name}: {count}';
  COUNTER_TYPE_CONFIG.members.baseName = '🌍・Leden';
  COUNTER_TYPE_CONFIG.members_only.baseName = '👤・Mensen';
  COUNTER_TYPE_CONFIG.bots.baseName = '🤖・Bots';

  setInterval(() => updateBoosts(client), 15 * 60 * 1000).unref();
}
