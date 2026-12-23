// Vaste panelen: het rollenmenu in "rollen" en het keuzemenu voor tickets in "support".
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, LabelBuilder, MessageFlags, ModalBuilder,
  SeparatorBuilder, StringSelectMenuBuilder, TextDisplayBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { getGuildConfig } from './config/guildConfig.js';
import { createTicket, getUserTicketCount } from './ticket.js';
import { checkRateLimit } from '../utils/rateLimiter.js';
import { STAFF, staffRollen } from './staff.js';
import { logger } from '../utils/logger.js';

export const HUISKLEUR = 0x43d17a;
const tekst = (content) => new TextDisplayBuilder().setContent(content);

export const MELDINGEN = [
  { naam: 'Aankondigingen', emoji: '📣' },
  { naam: 'Events', emoji: '📅' },
  { naam: 'Giveaways', emoji: '🎁' },
  { naam: 'Gaming', emoji: '🎮' },
];
export const KLEUREN = [
  { naam: 'Rood', emoji: '🔴', kleur: 0xed4245 }, { naam: 'Oranje', emoji: '🟠', kleur: 0xf0883e },
  { naam: 'Geel', emoji: '🟡', kleur: 0xf7e25b }, { naam: 'Groen', emoji: '🟢', kleur: 0x57f287 },
  { naam: 'Blauw', emoji: '🔵', kleur: 0x3498db }, { naam: 'Paars', emoji: '🟣', kleur: 0x9b59b6 },
  { naam: 'Turkoois', emoji: '🩵', kleur: 0x1abc9c },
  { naam: 'Bruin', emoji: '🟤', kleur: 0xa0714f }, { naam: 'Wit', emoji: '⚪', kleur: 0xf5f5f5 },
];
const UIT = 'uit';
const sleutel = (guildId) => `guild:${guildId}:rollenmenu`;

/** Maakt ontbrekende menurollen aan en onthoudt hun id's. Geeft het aantal nieuwe rollen terug. */
export async function zorgVoorMenurollen(client, guild) {
  const ids = await client.db.get(sleutel(guild.id), {}) ?? {};
  let nieuw = 0;
  for (const { naam, kleur } of [...MELDINGEN, ...KLEUREN]) {
    if (guild.roles.cache.has(ids[naam])) continue;
    const role = guild.roles.cache.find((r) => r.name === naam && !r.managed)
      ?? await guild.roles.create({ name: naam, permissions: [], ...(kleur && { colors: { primaryColor: kleur } }), reason: 'Rollenmenu' }).then((r) => { nieuw++; return r; });
    ids[naam] = role.id;
  }
  // Rollen die niet meer in het menu staan, verdwijnen als niemand ze heeft.
  const namen = [...MELDINGEN, ...KLEUREN].map(({ naam }) => naam);
  for (const naam of Object.keys(ids).filter((oud) => !namen.includes(oud))) {
    const role = guild.roles.cache.get(ids[naam]);
    if (role && role.members.size === 0) await role.delete('Uit het rollenmenu gehaald');
    delete ids[naam];
  }
  await client.db.set(sleutel(guild.id), ids);
  return nieuw;
}

export function regelsPaneel(supportId) {
  const regels = [
    '**Respecteer elkaar.** Geen pesten, racisme, discriminatie of bedreigingen.',
    '**Geen spam** en niet onnodig mensen pingen.',
    '**Geen reclame** of invites van andere servers, ook niet via DM.',
    '**Geen naaktbeelden, gore of illegale dingen.**',
    "**Deel geen privégegevens of foto's van anderen** zonder toestemming.",
    "**Gebruik elk kanaal waar het voor is.** Foto's horen in media.",
    `**Luister naar de staff.** Oneens met een straf? Open een ticket in ${supportId ? `<#${supportId}>` : 'support'}.`,
  ];
  return {
    flags: MessageFlags.IsComponentsV2,
    components: [new ContainerBuilder().setAccentColor(HUISKLEUR)
      .addTextDisplayComponents(tekst('## 📌 Regels van VanDaaro'))
      .addTextDisplayComponents(tekst(regels.map((regel, i) => `${i + 1}. ${regel}`).join('\n')))
      .addSeparatorComponents(new SeparatorBuilder())
      .addTextDisplayComponents(tekst('**Straffen**\n3 waarschuwingen is een timeout van 1 uur, 5 is een kick. Bij iets ernstigs volgt meteen een ban.'))
      .addSeparatorComponents(new SeparatorBuilder())
      .addTextDisplayComponents(tekst("**Goed om te weten**\nDe staff kan verwijderde en bewerkte berichten en foto's terugzien, en leden kunnen de laatste terughalen met `,s`. De bot telt hoeveel je typt en praat."))],
    allowedMentions: { parse: [] },
  };
}

/** Naam van de kleur -> rol-id. */
export async function kleurRollen(client, guildId) {
  const ids = await client.db.get(sleutel(guildId), {}) ?? {};
  return Object.fromEntries(KLEUREN.filter(({ naam }) => ids[naam]).map(({ naam }) => [naam, ids[naam]]));
}

/** Kleurrollen (en eigen rollen van boosters) staan boven gewone rollen, maar altijd onder de moderators. */
const APART = /(^|\s)(VIP|OG|Ladies|Meest actief)$/; // boven de gewone ledenrol, anders krijgen ze geen eigen groep in de ledenlijst

export async function ordenRollen(client, guild, plafond, eigenRolIds = []) {
  const ids = await client.db.get(sleutel(guild.id), {}) ?? {};
  const kleurIds = KLEUREN.map(({ naam }) => ids[naam]);
  const staff = await staffRollen(client, guild.id);
  const staffIds = STAFF.map((rol) => staff[rol.sleutel]);
  const rang = (role) => (staffIds.includes(role.id) ? 3 + staffIds.indexOf(role.id) : eigenRolIds.includes(role.id) ? 2 : kleurIds.includes(role.id) ? 1 : role.tags?.premiumSubscriberRole || APART.test(role.name) ? 0.5 : 0);
  await guild.roles.fetch(); // nieuwe rollen delen eerst positie 1, dus werk met de actuele stand
  const alle = [...guild.roles.cache.values()].filter((role) => role.id !== guild.id).sort((a, b) => a.comparePositionTo(b));
  const grens = alle.findIndex((role) => role.id === plafond.id);
  const onder = alle.slice(0, grens);
  const gewenst = [...onder].sort((a, b) => rang(a) - rang(b));
  if (gewenst.every((role, i) => role === onder[i])) return;
  // Stuur de volledige lijst: bij een deel kan een positie boven de eigen rol van de bot uitkomen en weigert Discord.
  await guild.roles.setPositions([...gewenst, ...alle.slice(grens)].map((role, i) => ({ role: role.id, position: i + 1 })));
}

export function rollenPaneel() {
  const kies = (id, placeholder, opties, max) => new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId(`rolkeuze:${id}`).setPlaceholder(placeholder).setMinValues(1).setMaxValues(max).addOptions(opties),
  );
  const optie = ({ naam, emoji }) => ({ label: naam, value: naam, emoji });
  return {
    flags: MessageFlags.IsComponentsV2,
    components: [new ContainerBuilder().setAccentColor(HUISKLEUR)
      .addTextDisplayComponents(tekst('### Kies je rollen\n-# Kies je iets nog een keer, dan gaat het er weer af.'))
      .addSeparatorComponents(new SeparatorBuilder())
      .addTextDisplayComponents(tekst('**Meldingen**\n-# Waarvoor wil je een ping? Meer dan één mag.'))
      .addActionRowComponents(kies('melding', 'Kies je meldingen', [...MELDINGEN.map(optie), { label: 'Alles uit', value: UIT, emoji: '🔕' }], MELDINGEN.length + 1))
      .addSeparatorComponents(new SeparatorBuilder())
      .addTextDisplayComponents(tekst('**Naamkleur**\n-# Eén kleur tegelijk.'))
      .addActionRowComponents(kies('kleur', 'Kies een kleur', [...KLEUREN.map(optie), { label: 'Geen kleur', value: UIT, emoji: '✖️' }], 1))
      .addActionRowComponents(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('mijnrollen').setLabel('Mijn rollen').setEmoji('🏷️').setStyle(ButtonStyle.Secondary),
      ))],
  };
}

export async function kiesRol(interaction, client, [soort]) {
  // Het paneel opnieuw tekenen maakt de keuzelijst weer leeg.
  await interaction.update(rollenPaneel());
  const zeg = (content) => interaction.followUp({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  try {
    const ids = await client.db.get(sleutel(interaction.guildId), {}) ?? {};
    const lijst = soort === 'kleur' ? KLEUREN : MELDINGEN;
    const alle = lijst.map(({ naam }) => ids[naam]).filter((id) => interaction.guild.roles.cache.has(id));
    const heeft = alle.filter((id) => interaction.member.roles.cache.has(id));
    const gekozen = interaction.values.filter((v) => v !== UIT).map((v) => ids[v]).filter((id) => alle.includes(id));

    let erbij = gekozen.filter((id) => !heeft.includes(id));
    let eraf = gekozen.filter((id) => heeft.includes(id));
    if (interaction.values.includes(UIT)) [erbij, eraf] = [[], heeft];
    else if (soort === 'kleur' && erbij.length) eraf = heeft;

    const over = [...interaction.member.roles.cache.keys()].filter((id) => id !== interaction.guildId && !eraf.includes(id));
    if (erbij.length || eraf.length) await interaction.member.roles.set([...new Set([...over, ...erbij])], 'Rollenmenu');
    const noem = (rolIds) => rolIds.map((id) => `<@&${id}>`).join(', ');
    const regels = [erbij.length && `✅ Erbij: ${noem(erbij)}`, eraf.length && `➖ Eraf: ${noem(eraf)}`].filter(Boolean);
    await zeg(regels.join('\n') || 'Er is niets veranderd.');
  } catch (error) {
    logger.error('Rol kiezen mislukt:', error);
    await zeg('Dat is niet gelukt. Vraag het team of mijn rol hoog genoeg staat.');
  }
}

export async function toonMijnRollen(interaction) {
  const rollen = [...interaction.member.roles.cache.values()]
    .filter((role) => role.id !== interaction.guildId)
    .sort((a, b) => b.comparePositionTo(a)).map((role) => `<@&${role.id}>`);
  await interaction.reply({
    content: rollen.length ? `**Jouw rollen**\n${rollen.join(' ')}`.slice(0, 2000) : 'Je hebt nog geen rollen.',
    flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] },
  });
}

// ---- Tickets ----

const ONDERWERPEN = {
  support: { label: 'Support', emoji: '🛟', uitleg: 'Hulp met iets in de server', vraag: 'Waar kunnen we mee helpen?' },
  report: { label: 'Report', emoji: '🚩', uitleg: 'Iemand of iets melden', vraag: 'Wie of wat wil je melden?' },
  vraag: { label: 'Vraag', emoji: '💡', uitleg: 'Een vraag aan het team', vraag: 'Wat is je vraag?' },
  ladies: { label: 'Ladies-rol', emoji: '💃', uitleg: 'Vraag de Ladies-rol aan', vraag: 'Vertel kort iets over je aanvraag' },
};

export function ticketPaneel() {
  return {
    flags: MessageFlags.IsComponentsV2,
    components: [new ContainerBuilder().setAccentColor(HUISKLEUR)
      .addTextDisplayComponents(tekst('### Hulp nodig?\nKies hieronder een onderwerp. Je krijgt dan een eigen kanaal met het team.'))
      .addSeparatorComponents(new SeparatorBuilder())
      .addActionRowComponents(new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder().setCustomId('ticketkeuze').setPlaceholder('Waar gaat het over?')
          .addOptions(Object.entries(ONDERWERPEN).map(([value, o]) => ({ value, label: o.label, description: o.uitleg, emoji: o.emoji }))),
      ))
      .addTextDisplayComponents(tekst('-# Alleen jij en het team kunnen je ticket lezen.'))],
  };
}

export async function kiesTicket(interaction) {
  const keuze = interaction.values[0];
  const onderwerp = ONDERWERPEN[keuze];
  if (!onderwerp) return;
  await interaction.showModal(new ModalBuilder().setCustomId(`ticketkeuze_modal:${keuze}`).setTitle(`Ticket: ${onderwerp.label}`)
    .addLabelComponents(new LabelBuilder().setLabel(onderwerp.vraag).setTextInputComponent(
      new TextInputBuilder().setCustomId('uitleg').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(900),
    )));
  await interaction.message.edit(ticketPaneel()).catch(() => {});
}

export async function maakTicket(interaction, client, [keuze]) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const onderwerp = ONDERWERPEN[keuze] ?? ONDERWERPEN.support;
    if (!await checkRateLimit(`${interaction.user.id}:create_ticket`, 3, 60_000)) {
      return void await interaction.editReply('Je maakt te snel tickets. Wacht even een minuut.');
    }
    const config = await getGuildConfig(client, interaction.guildId);
    const max = config.maxTicketsPerUser ?? 3;
    if (await getUserTicketCount(interaction.guildId, interaction.user.id) >= max) {
      return void await interaction.editReply(`Je hebt al ${max} open tickets. Sluit er eerst een.`);
    }
    const { channel } = await createTicket(
      interaction.guild, interaction.member, config.ticketCategoryId || null,
      `${onderwerp.label} - ${interaction.fields.getTextInputValue('uitleg')}`,
    );
    await interaction.editReply(`Je ticket staat klaar: ${channel}`);
  } catch (error) {
    logger.error('Ticket via menu mislukt:', error);
    await interaction.editReply('Je ticket kon niet worden gemaakt. Probeer het zo nog eens.');
  }
}

/** Zet een paneel neer, of werkt het bestaande bericht bij. Geeft het bericht terug. */
export async function plaatsOfVernieuw(channel, berichtId, paneel) {
  const bestaand = berichtId && await channel.messages.fetch(berichtId).catch(() => null);
  if (bestaand) return bestaand.edit({ content: null, embeds: [], ...paneel });
  return channel.send(paneel);
}
