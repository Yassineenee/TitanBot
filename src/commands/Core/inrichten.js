import { ChannelType, MessageFlags, PermissionFlagsBits as P, SlashCommandBuilder } from 'discord.js';
import { getConfiguration, initializeJoinToCreate } from '../../services/joinToCreateService.js';
import { activateCountingGame, getCountingGameConfig } from '../../services/countingGameService.js';
import { getServerCounters, saveServerCounters } from '../../services/serverstatsService.js';
import { eigenRolIds } from '../../services/boosts.js';
import { ordenRollen, plaatsOfVernieuw, rollenPaneel, ticketPaneel, zorgVoorMenurollen } from '../../services/panelen.js';
import { bewaarLogkanalen, LOGKANALEN } from '../../services/logkanalen.js';
import { poort, zetPoortAan } from '../../services/verificatie.js';
import { getGuildConfig, setGuildConfig } from '../../services/config/guildConfig.js';
import { owoRol } from '../../services/eigenKanaal.js';
import { logger } from '../../utils/logger.js';

const { GuildText: TEXT, GuildVoice: VOICE, GuildCategory: CATEGORY } = ChannelType;

// Rollen met extra rechten. Iedereen mist deze rechten; wie de rol heeft, krijgt ze.
const PERM_ROLLEN = [
  { sleutel: 'pic', naam: '📸 Pic Perms', color: 0xf5a623, rechten: [] },
  { sleutel: 'link', naam: '🔗 Link Perms', color: 0x3aa6ff, rechten: [] },
  { sleutel: 'ladies', naam: 'Ladies', color: 0xf5a3d0, rechten: [] },
  { sleutel: 'vc', naam: '🎥 VC Perms', color: 0xa259ff, rechten: [P.Stream, P.UseSoundboard, P.UseExternalSounds] },
];

const DRAADJES = [P.CreatePublicThreads, P.CreatePrivateThreads];
const BESTANDEN = { deny: [P.AttachFiles], pic: [P.AttachFiles] };
const GEEN_MEDIA = { deny: [P.AttachFiles, P.EmbedLinks], pic: [P.AttachFiles], link: [P.EmbedLinks] };
const LEZEN = { deny: [P.SendMessages, ...DRAADJES] };

// naam: tekst na de emoji, daaraan herkent de bot het kanaal. oud: eerdere naam die wordt hernoemd.
// open: ook zichtbaar zonder verificatie. poort: juist verborgen na verificatie. stil: ook het team kan hier niet praten.
// deny geldt voor iedereen; pic, link en vc geven het recht terug aan die rol. Het team en de bot houden toegang.
const INDELING = [
  { naam: '» Stats', kanalen: [
    { emoji: '🌍', naam: 'Leden:', type: VOICE, teller: (guild) => guild.memberCount, deny: [P.Connect, P.SendMessages] },
    { emoji: '💜', naam: 'Boosts:', type: VOICE, teller: (guild) => guild.premiumSubscriptionCount ?? 0, deny: [P.Connect, P.SendMessages] },
  ] },
  { naam: '» Welkom', kanalen: [
    { emoji: '🔐', naam: 'verificatie', topic: 'Verifieer je hier om de rest van de server te zien.', poort: true, open: true, deny: [P.SendMessages, P.AddReactions, ...DRAADJES] },
    { emoji: '🌴', naam: 'welkom', topic: 'Nieuwe leden worden hier begroet.', ...LEZEN },
    { emoji: '📌', naam: 'regels', topic: 'De regels van VanDaaro. Lees ze even door.', open: true, ...LEZEN },
    { emoji: '🔔', naam: 'mededelingen', topic: 'Nieuws van het team.', ...LEZEN },
    { emoji: '🎨', naam: 'rollen', topic: 'Kies hier je meldingen en je naamkleur.', ...LEZEN },
    { emoji: '🚀', naam: 'boosts', topic: 'Bedankt aan iedereen die de server boost!', ...LEZEN },
  ] },
  { naam: '» Algemeen', oud: 'Text Channels', kanalen: [
    { emoji: '🔥', naam: 'chat', oud: 'general', topic: "Gewoon kletsen. Foto's, video's en bestanden horen in media.", traag: 2, ...GEEN_MEDIA },
    { emoji: '🎬', naam: 'media', topic: "Deel hier je foto's, video's, clips en bestanden.", traag: 5 },
    { emoji: '🧩', naam: 'cmds', topic: 'Commando\'s van de bot, zoals /help en ,vc help.', ...BESTANDEN },
  ] },
  { naam: '» Games', kanalen: [
    { emoji: '🎁', naam: 'giveaways', topic: 'Doe mee aan giveaways met de knop onder het bericht.', ...LEZEN },
    { emoji: '🦊', naam: 'owo', oud: 'casino', topic: 'Speel hier met de OwO-bot, bijvoorbeeld: owo hunt', owo: true },
    { emoji: '🧮', naam: 'tellen', topic: 'Tel om de beurt: de een zegt 1, de ander 2. Dubbel tellen of een fout getal? Dan begint het opnieuw bij 1.', deny: [P.AttachFiles, P.EmbedLinks, ...DRAADJES] },
  ] },
  { naam: '» Support', kanalen: [{ emoji: '🛟', naam: 'support', topic: 'Hulp nodig? Kies een onderwerp in het menu.', ...LEZEN }] },
  { naam: '» Voice', oud: 'Voice Channels', kanalen: [
    { emoji: '🌙', naam: 'afk', type: VOICE, stil: true, deny: [P.Speak, P.SendMessages, P.Stream, P.UseSoundboard] },
    { emoji: '🎧', naam: 'lounge', oud: 'General', type: VOICE, ...BESTANDEN },
    { emoji: '✨', naam: 'nieuw kanaal', type: VOICE, deny: [P.Speak, P.SendMessages] },
  ] },
  { naam: '» Tickets', oud: 'Tickets', kanalen: [] },
  { naam: '» Team', deny: [P.ViewChannel], kanalen: [
    ...LOGKANALEN.map(({ emoji, naam, topic }) => ({ emoji, naam, topic, deny: [P.ViewChannel] })),
    { emoji: '🔍', naam: 'bot-logs', topic: 'Al het andere dat de bot doet, alleen voor het team.', deny: [P.ViewChannel] },
  ] },
];

const volleNaam = (item) => (item.emoji ? `${item.emoji}・${item.naam}` : item.naam);

export default {
  data: new SlashCommandBuilder()
    .setName('inrichten')
    .setDescription('Maak de standaardkanalen van de server aan (alleen beheerders)')
    .setDefaultMemberPermissions(P.Administrator),
  category: 'Core',

  async execute(interaction, _config, client) {
    const { guild } = interaction;
    if (!guild || !interaction.memberPermissions?.has(P.Administrator)) {
      return interaction.reply({ content: 'Alleen beheerders van de server kunnen dit gebruiken.', flags: MessageFlags.Ephemeral });
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const channels = await guild.channels.fetch();
    const bot = guild.members.me ?? await guild.members.fetchMe();
    const modRole = (await getGuildConfig(client, guild.id))?.modRole;
    const team = [bot.id, ...(modRole && guild.roles.cache.has(modRole) ? [modRole] : [])];
    const fouten = [];
    const result = {};
    let gemaakt = 0;
    let aangepast = 0;

    const botRechten = bot.permissions;
    const lid = guild.roles.cache.get((await poort(client, guild.id))?.rolId) ?? guild.roles.cache.find((r) => r.name === 'Lid' && !r.managed);
    // Rollen eerst: daarna pas verliest iedereen de rechten die bij de rol horen.
    const rollen = {};
    try {
      const alleRollen = await guild.roles.fetch();
      for (const { sleutel, naam, color, rechten } of PERM_ROLLEN) {
        rollen[sleutel] = alleRollen.find((r) => r.name === naam);
        if (!rollen[sleutel]) {
          rollen[sleutel] = await guild.roles.create({ name: naam, colors: { primaryColor: color }, permissions: rechten.filter((bit) => botRechten.has(bit)), reason: '/inrichten' });
          gemaakt++;
        }
      }
      const verdiend = PERM_ROLLEN.flatMap((r) => r.rechten).filter((bit) => botRechten.has(bit));
      const mod = modRole && guild.roles.cache.get(modRole);
      if (mod && !verdiend.every((bit) => mod.permissions.has(bit))) await mod.setPermissions(mod.permissions.add(...verdiend), '/inrichten');
      const iedereen = guild.roles.everyone;
      if (verdiend.some((bit) => iedereen.permissions.has(bit))) await iedereen.setPermissions(iedereen.permissions.remove(...verdiend), '/inrichten');
    } catch (error) {
      logger.error('Rollen inrichten mislukt:', error);
      fouten.push(`Rollen: ${error.message}`);
    }

    // Discord weigert rechten die de bot zelf niet heeft. Die heeft iedereen dan ook niet, dus overslaan kan.
    const eigen = (bits) => bits.filter((bit) => botRechten.has(bit));
    const rechtenVoor = ({ deny: verboden = [], ...item }) => {
      const deny = eigen(verboden);
      // De OwO-bot ziet alleen zijn eigen kanaal.
      const owo = owoRol(guild);
      const owoRecht = owo ? [{ id: owo.id, [item.owo ? 'allow' : 'deny']: [P.ViewChannel] }] : [];
      if (!deny.length) return owoRecht;
      const extra = item.type === VOICE ? [P.ViewChannel, P.Connect] : [P.ViewChannel, P.ReadMessageHistory, P.SendMessages, P.EmbedLinks];
      return [
        ...owoRecht,
        { id: guild.id, deny, allow: item.open ? [P.ViewChannel, P.ReadMessageHistory] : [] },
        ...(item.poort && lid ? [{ id: lid.id, deny: [P.ViewChannel] }] : []),
        ...team.map((id) => (item.stil
          ? { id, allow: extra, deny }
          : { id, allow: [...new Set([...deny, ...(item.teller && id !== bot.id ? [] : extra)])] })),
        ...PERM_ROLLEN.filter(({ sleutel }) => item[sleutel] && rollen[sleutel]).map(({ sleutel }) => ({ id: rollen[sleutel].id, allow: item[sleutel] })),
      ];
    };
    const kaleNaam = (channel) => channel.name.split('・').at(-1);
    const zoek = (type, item) => channels.find((c) => c?.type === type && (item.teller ? kaleNaam(c).startsWith(item.naam) : kaleNaam(c) === item.naam))
      ?? (item.oud && channels.find((c) => c?.type === type && kaleNaam(c) === item.oud));

    const zorgVoor = async (item, type, parent) => {
      const naam = item.teller ? `${volleNaam(item)} ${item.teller(guild)}` : volleNaam(item);
      try {
        const bestaand = zoek(type, item);
        const permissionOverwrites = rechtenVoor(item);
        const extra = { ...(item.topic && { topic: item.topic }), ...(item.traag && { rateLimitPerUser: item.traag }) };
        if (!bestaand) {
          const channel = await guild.channels.create({ name: naam, type, parent: parent?.id, permissionOverwrites, ...extra, reason: '/inrichten' });
          channels.set(channel.id, channel);
          gemaakt++;
          return channel;
        }
        const changes = Object.fromEntries(Object.entries(extra).filter(([key, value]) => bestaand[key] !== value));
        if (bestaand.name !== naam) changes.name = naam;
        if (parent && bestaand.parentId !== parent.id) changes.parent = parent.id;
        let anders = Object.keys(changes).length > 0;
        if (anders) await bestaand.edit({ ...changes, lockPermissions: false, reason: '/inrichten' });
        for (const { id, allow = [], deny = [] } of permissionOverwrites) {
          const nu = bestaand.permissionOverwrites.cache.get(id);
          if (nu && allow.every((bit) => nu.allow.has(bit)) && deny.every((bit) => nu.deny.has(bit))) continue;
          const waarden = Object.fromEntries(Object.entries(P)
            .filter(([, bit]) => allow.includes(bit) || deny.includes(bit))
            .map(([recht, bit]) => [recht, allow.includes(bit)]));
          await bestaand.permissionOverwrites.edit(id, waarden, { reason: '/inrichten' });
          anders = true;
        }
        if (anders) aangepast++;
        return bestaand;
      } catch (error) {
        logger.error(`Inrichten mislukt voor ${naam}:`, error);
        fouten.push(`${naam}: ${error.message}`);
        return null;
      }
    };

    const volgorde = [];
    for (const groep of INDELING) {
      const category = await zorgVoor(groep, CATEGORY);
      if (!category) continue;
      volgorde.push({ channel: category.id, position: volgorde.length });
      for (const [index, item] of groep.kanalen.entries()) {
        const channel = await zorgVoor(item, item.type ?? TEXT, category);
        if (!channel) continue;
        result[item.naam] = channel;
        volgorde.push({ channel: channel.id, position: index });
      }
    }
    await guild.channels.setPositions(volgorde).catch((error) => fouten.push(`Volgorde: ${error.message}`));

    // Koppel de functies van de bot aan de nieuwe kanalen.
    const koppel = async (naam, actie) => {
      try { await actie(); } catch (error) { fouten.push(`${naam}: ${error.userMessage ?? error.message}`); }
    };
    await koppel('Ledenteller', async () => {
      const channel = result['Leden:'];
      const counters = await getServerCounters(client, guild.id);
      if (channel && !counters.some((c) => c.channelId === channel.id)) {
        await saveServerCounters(client, guild.id, [...counters, {
          id: `${Date.now()}`, type: 'members', channelId: channel.id, guildId: guild.id, createdAt: new Date().toISOString(), enabled: true,
        }]);
      }
    });
    await koppel('Telspel', async () => {
      const channel = result['tellen'];
      const config = await getCountingGameConfig(client, guild.id);
      if (channel && !config?.enabled) await activateCountingGame(client, guild.id, channel.id);
    });
    await koppel('Nieuw kanaal', async () => {
      const channel = result['nieuw kanaal'];
      const config = await getConfiguration(client, guild.id);
      if (channel && !config.triggerChannels?.length) {
        await initializeJoinToCreate(client, guild.id, channel.id, {
          nameTemplate: "🔊 {display_name}'s kanaal", userLimit: 0, bitrate: 64000, categoryId: channel.parentId,
        });
      }
    });

    await koppel('Logkanalen', async () => {
      await bewaarLogkanalen(client, guild.id, result);
      const config = await getGuildConfig(client, guild.id);
      if (result['ticket-logs'] && config.ticketLogsChannelId !== result['ticket-logs'].id) {
        await setGuildConfig(client, guild.id, { ...config, ticketLogsChannelId: result['ticket-logs'].id });
      }
    });
    await koppel('Verificatie', () => zetPoortAan(client, guild, {
      channel: result.verificatie, regels: result.regels, lid, mod: modRole && guild.roles.cache.get(modRole),
    }));
    await koppel('Rollenmenu', async () => {
      gemaakt += await zorgVoorMenurollen(client, guild);
      await ordenRollen(client, guild, (modRole && guild.roles.cache.get(modRole)) ?? bot.roles.highest, await eigenRolIds(client, guild.id));
      const sleutel = `guild:${guild.id}:rollenpaneel`;
      if (result.rollen) await client.db.set(sleutel, (await plaatsOfVernieuw(result.rollen, await client.db.get(sleutel, null), rollenPaneel())).id);
    });
    await koppel('Ticketmenu', async () => {
      const config = await getGuildConfig(client, guild.id);
      if (!result.support) return;
      const bericht = await plaatsOfVernieuw(result.support, config.ticketPanelChannelId === result.support.id && config.ticketPanelMessageId, ticketPaneel());
      if (config.ticketPanelMessageId !== bericht.id) {
        await setGuildConfig(client, guild.id, { ...config, ticketPanelChannelId: result.support.id, ticketPanelMessageId: bericht.id });
      }
    });

    const regels = [`Klaar! ${gemaakt} gemaakt, ${aangepast} aangepast.`];
    if (fouten.length) regels.push('', 'Niet gelukt:', ...fouten.map((f) => `• ${f}`));
    await interaction.editReply({ content: regels.join('\n').slice(0, 2000) });
  },
};
