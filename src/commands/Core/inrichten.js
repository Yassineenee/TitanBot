import { ChannelType, MessageFlags, PermissionFlagsBits as P, SlashCommandBuilder } from 'discord.js';
import { BOOST_PREFIX } from '../../nl.js';
import { getConfiguration, initializeJoinToCreate } from '../../services/joinToCreateService.js';
import { activateCountingGame, getCountingGameConfig } from '../../services/countingGameService.js';
import { getServerCounters, saveServerCounters } from '../../services/serverstatsService.js';
import { getGuildConfig } from '../../services/config/guildConfig.js';
import { logger } from '../../utils/logger.js';

const { GuildText: TEXT, GuildVoice: VOICE, GuildCategory: CATEGORY } = ChannelType;

// lees: alleen het team en de bot typen hier. oud: bestaande naam die wordt hernoemd in plaats van dubbel gemaakt.
const INDELING = [
  { naam: '» Stats', kanalen: [
    { naam: '👥・Leden:', type: VOICE, dicht: true },
    { naam: BOOST_PREFIX, type: VOICE, dicht: true },
  ] },
  { naam: '» Welkom', kanalen: [
    { naam: '👋・welkom', oud: 'welkom', lees: true },
    { naam: '📜・regels', lees: true },
    { naam: '📢・mededelingen', lees: true },
    { naam: '🎭・rollen', lees: true },
    { naam: '💎・boosts', lees: true },
  ] },
  { naam: '» Algemeen', oud: 'Text Channels', kanalen: [
    { naam: '💬・chat', oud: 'general' },
    { naam: '📷・media' },
    { naam: '🤖・cmds' },
  ] },
  { naam: '» Games', kanalen: [
    { naam: '🎉・giveaways', lees: true },
    { naam: '🎰・casino' },
    { naam: '🔢・tellen' },
  ] },
  { naam: '» Support', kanalen: [{ naam: '🎫・support', oud: 'support', lees: true }] },
  { naam: '» Voice', oud: 'Voice Channels', kanalen: [
    { naam: '💤・afk', type: VOICE, stil: true },
    { naam: '🛋️・lounge', oud: 'General', type: VOICE },
    { naam: '➕・nieuw kanaal', type: VOICE },
  ] },
  { naam: '» Tickets', oud: 'Tickets', kanalen: [] },
  { naam: '» Team', team: true, kanalen: [{ naam: '📋・bot-logs', oud: 'bot-logs', team: true }] },
];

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

    const rechten = ({ lees, dicht, stil, team: besloten }) => {
      if (besloten) return [{ id: guild.id, deny: [P.ViewChannel] }, ...team.map((id) => ({ id, allow: [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.ReadMessageHistory] }))];
      if (lees) return [{ id: guild.id, deny: [P.SendMessages] }, ...team.map((id) => ({ id, allow: [P.ViewChannel, P.SendMessages, P.EmbedLinks] }))];
      if (dicht) return [{ id: guild.id, deny: [P.Connect] }, { id: bot.id, allow: [P.ViewChannel, P.Connect, P.ManageChannels] }];
      if (stil) return [{ id: guild.id, deny: [P.Speak] }];
      return [];
    };
    const zoek = (type, naam, oud) => channels.find((c) => c?.type === type && c.name.startsWith(naam))
      ?? (oud && channels.find((c) => c?.type === type && c.name === oud));

    const zorgVoor = async (item, type, parent) => {
      try {
        const bestaand = zoek(type, item.naam, item.oud);
        const permissionOverwrites = rechten(item);
        if (!bestaand) {
          const name = item.dicht ? `${item.naam} ${item.naam === BOOST_PREFIX ? guild.premiumSubscriptionCount ?? 0 : guild.memberCount}` : item.naam;
          const channel = await guild.channels.create({ name, type, parent: parent?.id, permissionOverwrites, reason: '/inrichten' });
          channels.set(channel.id, channel);
          gemaakt++;
          return channel;
        }
        const changes = {};
        if (!bestaand.name.startsWith(item.naam)) changes.name = item.naam;
        if (parent && bestaand.parentId !== parent.id) changes.parent = parent.id;
        if (Object.keys(changes).length) {
          await bestaand.edit({ ...changes, lockPermissions: false, reason: '/inrichten' });
          aangepast++;
        }
        for (const { id, allow = [], deny = [] } of permissionOverwrites) {
          const waarden = Object.fromEntries(Object.entries(P)
            .filter(([, bit]) => allow.includes(bit) || deny.includes(bit))
            .map(([naam, bit]) => [naam, allow.includes(bit)]));
          await bestaand.permissionOverwrites.edit(id, waarden, { reason: '/inrichten' });
        }
        return bestaand;
      } catch (error) {
        logger.error(`Inrichten mislukt voor ${item.naam}:`, error);
        fouten.push(`${item.naam}: ${error.message}`);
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
      const channel = result['👥・Leden:'];
      const counters = await getServerCounters(client, guild.id);
      if (channel && !counters.some((c) => c.channelId === channel.id)) {
        await saveServerCounters(client, guild.id, [...counters, {
          id: `${Date.now()}`, type: 'members', channelId: channel.id, guildId: guild.id, createdAt: new Date().toISOString(), enabled: true,
        }]);
      }
    });
    await koppel('Telspel', async () => {
      const channel = result['🔢・tellen'];
      const config = await getCountingGameConfig(client, guild.id);
      if (channel && !config?.enabled) await activateCountingGame(client, guild.id, channel.id);
    });
    await koppel('Nieuw kanaal', async () => {
      const channel = result['➕・nieuw kanaal'];
      const config = await getConfiguration(client, guild.id);
      if (channel && !config.triggerChannels?.length) {
        await initializeJoinToCreate(client, guild.id, channel.id, {
          nameTemplate: "🔊 {display_name}'s kanaal", userLimit: 0, bitrate: 64000, categoryId: channel.parentId,
        });
      }
    });

    const regels = [`Klaar! ${gemaakt} gemaakt, ${aangepast} aangepast.`];
    if (fouten.length) regels.push('', 'Niet gelukt:', ...fouten.map((f) => `• ${f}`));
    await interaction.editReply({ content: regels.join('\n').slice(0, 2000) });
  },
};
