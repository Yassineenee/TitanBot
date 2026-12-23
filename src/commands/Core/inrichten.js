import { createHash } from 'node:crypto';
import { ChannelType, MessageFlags, PermissionFlagsBits as P, PermissionsBitField, SlashCommandBuilder } from 'discord.js';
import { getConfiguration, initializeJoinToCreate } from '../../services/joinToCreateService.js';
import { activateCountingGame, getCountingGameConfig } from '../../services/countingGameService.js';
import { getServerCounters, saveServerCounters } from '../../services/serverstatsService.js';
import { eigenRolIds } from '../../services/boosts.js';
import { KLEUREN, kleurRollen, MELDINGEN, ordenRollen, plaatsOfVernieuw, regelsPaneel, rollenPaneel, ticketPaneel, zorgVoorMenurollen } from '../../services/panelen.js';
import { kanGlimmen, rolKleuren, STIJLEN } from '../../services/rolstijl.js';
import { bewaarLogkanalen, LOGKANALEN } from '../../services/logkanalen.js';
import { LEDENRECHTEN, poort, verificatiePaneel, zetPoortAan } from '../../services/verificatie.js';
import { getLevelingConfig, saveLevelingConfig } from '../../services/leveling/leveling.js';
import { commandoLijst } from '../../services/kommaCommandos.js';
import { bewaarStaff, STAFF, staffRechten } from '../../services/staff.js';
import { getGuildConfig, setGuildConfig } from '../../services/config/guildConfig.js';
import { owoRol } from '../../services/eigenKanaal.js';
import { werkBordBij } from '../../services/uitnodigingen.js';
import { logger } from '../../utils/logger.js';

const { GuildText: TEXT, GuildVoice: VOICE, GuildCategory: CATEGORY } = ChannelType;

// Rollen met extra rechten. Iedereen mist deze rechten; wie de rol heeft, krijgt ze.
const PERM_ROLLEN = [
  { sleutel: 'pic', naam: '📸 Pic Perms', color: 0xf5a623, rechten: [] },
  { sleutel: 'link', naam: '🔗 Link Perms', color: 0x3aa6ff, rechten: [] },
  { sleutel: 'ladies', naam: 'Ladies', color: 0xf5a3d0, rechten: [], apart: true },
  { sleutel: 'vc', naam: '🎥 VC Perms', color: 0xa259ff, rechten: [P.UseSoundboard, P.UseExternalSounds] },
  // als: krijgt in de kanalen hetzelfde als die andere rol. apart: eigen groep in de ledenlijst.
  { sleutel: 'vip', naam: '💎 VIP', color: 0x22d3ee, rechten: [], als: 'pic', apart: true },
  { sleutel: 'week', naam: '🏆 Meest actief', color: 0xf97316, rechten: [], apart: true },
  { sleutel: 'og', naam: '👑 OG', color: 0xfacc15, rechten: [], als: 'pic', apart: true },
];

// Vanaf dit level krijgt iemand de rol vanzelf.
const LEVELROLLEN = { 10: 'pic', 20: 'link', 30: 'vc' };

const DRAADJES = [P.CreatePublicThreads, P.CreatePrivateThreads];
const BESTANDEN = { deny: [P.AttachFiles], pic: [P.AttachFiles] };
// Linkvoorbeelden mogen wel, anders werken gifs niet. De bot haalt ze weg bij links die geen gif zijn (gifs.js).
const GEEN_MEDIA = { deny: [P.AttachFiles], pic: [P.AttachFiles], link: [P.EmbedLinks] };
const MEELEZEN = [P.ViewChannel, P.ReadMessageHistory];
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
    { emoji: '🔔', naam: 'mededelingen', topic: 'Nieuws van het team.', ...LEZEN, staff: { 4: [P.SendMessages, P.EmbedLinks, P.AttachFiles] } },
    { emoji: '🎨', naam: 'rollen', topic: 'Kies hier je meldingen en je naamkleur.', ...LEZEN },
    { emoji: '📨', naam: 'invites', topic: 'Wie heeft wie uitgenodigd? Bij 5 uitnodigingen krijg je VIP.', ...LEZEN },
    { emoji: '🚀', naam: 'boosts', topic: 'Bedankt aan iedereen die de server boost!', ...LEZEN },
  ] },
  { naam: '» Algemeen', oud: 'Text Channels', kanalen: [
    { emoji: '🔥', naam: 'chat', oud: 'general', topic: "Gewoon kletsen. Gifs mogen, foto's, video's en bestanden horen in media.", ...GEEN_MEDIA },
    { emoji: '🎬', naam: 'media', topic: "Deel hier je foto's, video's, clips en bestanden." },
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
  { naam: '» Team', deny: [P.ViewChannel], staff: { 2: MEELEZEN }, kanalen: [
    { emoji: '💬', naam: 'staff-chat', topic: 'Overleg voor de hele staff.', deny: [P.ViewChannel], staff: { 1: [...MEELEZEN, P.SendMessages, P.AttachFiles, P.EmbedLinks] } },
    // Geen staffrol heeft hier toegang: alleen de eigenaar van de server ziet dit kanaal.
    { emoji: '📖', naam: 'mijn-cmds', topic: 'Alleen voor jou: alle commando\'s met uitleg.', deny: [P.ViewChannel] },
    // Helpers zien alleen de logs van hun eigen werk, vanaf Moderator zie je alles.
    ...LOGKANALEN.map(({ emoji, naam, topic }) => ({ emoji, naam, topic, deny: [P.ViewChannel], staff: { [['mute-logs', 'bericht-logs'].includes(naam) ? 1 : 2]: MEELEZEN } })),
    { emoji: '🔍', naam: 'bot-logs', topic: 'Al het andere dat de bot doet, alleen voor het team.', deny: [P.ViewChannel], staff: { 2: MEELEZEN } },
  ] },
];

const volleNaam = (item) => (item.emoji ? `${item.emoji}・${item.naam}` : item.naam);

const DELEN = [
  { name: 'Kanalen', value: 'kanalen' },
  { name: 'Rollen en rollenmenu', value: 'rollen' },
  { name: 'Ticketmenu', value: 'tickets' },
  { name: 'Verificatie', value: 'verificatie' },
  { name: 'Logkanalen', value: 'logs' },
  { name: 'Alles (zet ook je eigen wijzigingen terug)', value: 'alles' },
];

const vingerafdruk = (vorm) => createHash('sha1').update(JSON.stringify(vorm)).digest('hex').slice(0, 12);
const som = (bits) => bits.reduce((totaal, bit) => totaal | bit, 0n);

export default {
  data: new SlashCommandBuilder()
    .setName('update')
    .setDescription('Voeg toe wat nieuw is in de bot, de rest blijft zoals het is (alleen beheerders)')
    .setDefaultMemberPermissions(P.Administrator)
    .addStringOption((option) => option.setName('onderdeel').setDescription('Zet één onderdeel opnieuw goed; leeg = alleen wat nieuw is').addChoices(...DELEN)),
  category: 'Core',

  async execute(interaction, _config, client) {
    const { guild } = interaction;
    if (!guild || !interaction.memberPermissions?.has(P.Administrator)) {
      return interaction.reply({ content: 'Alleen beheerders van de server kunnen dit gebruiken.', flags: MessageFlags.Ephemeral });
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const keuze = interaction.options?.getString('onderdeel') ?? null;
    const opnieuw = (deel) => keuze === 'alles' || keuze === deel;
    // Met een gekozen onderdeel blijft al het andere ongemoeid.
    const meedoen = (deel) => !keuze || opnieuw(deel);
    const reason = '/update';

    // stand: wat er de vorige keer is toegepast. Alleen verschillen daarmee worden uitgevoerd,
    // dus wat iemand zelf hernoemt, verplaatst of verwijdert, blijft zo.
    const standSleutel = `guild:${guild.id}:stand`;
    const bewaard = await client.db.get(standSleutel, null);
    // Al ingericht met het oude commando: dan is de huidige server het beginpunt.
    const beginpunt = !bewaard && Boolean(await poort(client, guild.id));
    const stand = { kanalen: {}, rollen: {}, delen: {}, ...bewaard };

    const channels = await guild.channels.fetch();
    await guild.roles.fetch();
    const bot = guild.members.me ?? await guild.members.fetchMe();
    const modRole = (await getGuildConfig(client, guild.id))?.modRole;
    const mod = modRole ? guild.roles.cache.get(modRole) : null;
    const team = [bot.id, ...(mod ? [mod.id] : [])];
    const nieuw = [];
    const gewijzigd = [];
    const fouten = [];
    const mislukt = (naam, error) => {
      logger.error(`Update mislukt voor ${naam}:`, error);
      fouten.push(`${naam}: ${error.userMessage ?? error.message}`);
    };

    /** Voert een onderdeel alleen uit als de inhoud anders is dan de vorige keer, of als erom gevraagd is. */
    const deel = async (sleutel, groep, label, vorm, actie, moet = false) => {
      const hash = vingerafdruk(vorm);
      if (beginpunt && !opnieuw(groep) && !moet) { stand.delen[sleutel] = hash; return; }
      if (!opnieuw(groep) && !moet && (!meedoen(groep) || stand.delen[sleutel] === hash)) return;
      try {
        await actie();
        stand.delen[sleutel] = hash;
        gewijzigd.push(label);
      } catch (error) {
        mislukt(label, error);
      }
    };

    const botRechten = bot.permissions;
    const lid = guild.roles.cache.get((await poort(client, guild.id))?.rolId) ?? guild.roles.cache.find((r) => ['.gg/vandaaro', 'Lid'].includes(r.name) && !r.managed);

    // Rollen eerst: daarna pas verliest iedereen de rechten die bij de rol horen.
    const rollen = {};
    for (const { sleutel, naam } of PERM_ROLLEN) {
      rollen[sleutel] = guild.roles.cache.get(stand.rollen[sleutel]) ?? guild.roles.cache.find((r) => r.name === naam);
      if (rollen[sleutel]) stand.rollen[sleutel] = rollen[sleutel].id;
    }
    await deel('permrollen', 'rollen', 'Rollen met extra rechten', PERM_ROLLEN.map((r) => [r.naam, String(som(r.rechten)), Boolean(r.apart)]), async () => {
      for (const { sleutel, naam, color, rechten, apart } of PERM_ROLLEN) {
        if (rollen[sleutel] && apart && !rollen[sleutel].hoist) await rollen[sleutel].setHoist(true, reason);
        if (rollen[sleutel] || (stand.rollen[sleutel] && !opnieuw('rollen'))) continue; // zelf verwijderd: niet terugzetten
        rollen[sleutel] = await guild.roles.create({ name: naam, colors: { primaryColor: color }, hoist: Boolean(apart), permissions: rechten.filter((bit) => botRechten.has(bit)), reason });
        stand.rollen[sleutel] = rollen[sleutel].id;
        nieuw.push(`rol ${naam}`);
      }
      const verdiend = PERM_ROLLEN.flatMap((r) => r.rechten).filter((bit) => botRechten.has(bit));
      if (mod && !verdiend.every((bit) => mod.permissions.has(bit))) await mod.setPermissions(mod.permissions.add(...verdiend), reason);
      const iedereen = guild.roles.everyone;
      if (verdiend.some((bit) => iedereen.permissions.has(bit))) await iedereen.setPermissions(iedereen.permissions.remove(...verdiend), reason);
      await ordenRollen(client, guild, mod ?? bot.roles.highest, await eigenRolIds(client, guild.id));
    });

    // Wie actief is, verdient vanzelf extra rechten.
    await deel('levelrollen', 'rollen', 'Levelrollen', Object.entries(LEVELROLLEN), async () => {
      const config = await getLevelingConfig(client, guild.id);
      const beloningen = { ...config.roleRewards };
      for (const [level, sleutel] of Object.entries(LEVELROLLEN)) if (rollen[sleutel]) beloningen[level] ??= rollen[sleutel].id;
      await saveLevelingConfig(client, guild.id, { ...config, roleRewards: beloningen });
    });

    // De vier staffrollen. De oude rol Moderator zat alleen op de bot en wordt de rol van de bot zelf.
    const staff = {};
    for (const { sleutel, naam } of STAFF) {
      staff[sleutel] = guild.roles.cache.get(stand.rollen[sleutel]) ?? guild.roles.cache.find((r) => r.name === naam && !r.managed && r.id !== mod?.id);
      if (staff[sleutel]) stand.rollen[sleutel] = staff[sleutel].id;
    }
    await deel('staff', 'rollen', 'Staffrollen', STAFF.map((r) => [r.naam, String(som(r.erbij))]), async () => {
      const mist = staffRechten(STAFF.length).filter((bit) => !botRechten.has(bit));
      if (mist.length) throw new Error(`de bot mist zelf: ${new PermissionsBitField(mist).toArray().join(', ')}`);
      if (mod?.name === 'Moderator' && mod.members.every((m) => m.user.bot)) await mod.edit({ name: 'VanDaaro Bot', reason });
      for (const [i, { sleutel, naam, color }] of STAFF.entries()) {
        const permissions = staffRechten(i + 1);
        if (staff[sleutel]) { await staff[sleutel].setPermissions(permissions, reason); continue; }
        if (stand.rollen[sleutel] && !opnieuw('rollen')) continue; // zelf verwijderd: niet terugzetten
        staff[sleutel] = await guild.roles.create({ name: naam, colors: { primaryColor: color }, hoist: true, permissions, reason });
        stand.rollen[sleutel] = staff[sleutel].id;
        nieuw.push(`rol ${naam}`);
      }
      await bewaarStaff(client, guild.id, Object.fromEntries(Object.entries(staff).filter(([, r]) => r).map(([k, r]) => [k, r.id])));
      await ordenRollen(client, guild, mod ?? bot.roles.highest, await eigenRolIds(client, guild.id));
      const config = await getGuildConfig(client, guild.id);
      if (staff.senior && (config.ticketStaffRoleId === mod?.id || !guild.roles.cache.has(config.ticketStaffRoleId))) await setGuildConfig(client, guild.id, { ...config, ticketStaffRoleId: staff.senior.id });
    });

    const rechtenVoor = ({ deny = [], ...item }) => {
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
        ...Object.entries(item.staff ?? {}).flatMap(([vanaf, allow]) => STAFF.slice(vanaf - 1).filter(({ sleutel }) => staff[sleutel]).map(({ sleutel }) => ({ id: staff[sleutel].id, allow }))),
        ...PERM_ROLLEN.filter(({ sleutel, als }) => item[als ?? sleutel] && rollen[sleutel]).map(({ sleutel, als }) => ({ id: rollen[sleutel].id, allow: item[als ?? sleutel] })),
      ];
    };
    // Discord weigert rechten die de bot zelf niet heeft. Die heeft iedereen dan ook niet, dus overslaan kan.
    const eigen = (bits = []) => bits.filter((bit) => botRechten.has(bit));

    const kaleNaam = (channel) => channel.name.split('・').at(-1);
    const zoek = (type, item) => channels.find((c) => c?.type === type && (item.teller ? kaleNaam(c).startsWith(item.naam) : kaleNaam(c) === item.naam))
      ?? (item.oud && channels.find((c) => c?.type === type && kaleNaam(c) === item.oud));

    const zorgVoor = async (item, type, parent, vorige, plek) => {
      const label = volleNaam(item);
      const naam = item.teller ? `${label} ${item.teller(guild)}` : label;
      const lijst = rechtenVoor(item);
      const nu = {
        naam: label, topic: item.topic ?? null, traag: item.traag ?? 0, groep: parent?.naam ?? null,
        rechten: Object.fromEntries(lijst.map(({ id, allow = [], deny = [] }) => [id, [String(som(allow)), String(som(deny))]])),
      };
      const vast = opnieuw('kanalen');
      const oud = stand.kanalen[item.naam] ?? stand.kanalen[item.oud];
      const bestaand = channels.get(oud?.id) ?? zoek(type, item) ?? null;
      const onthoud = (channel) => {
        if (item.oud && item.oud !== item.naam) delete stand.kanalen[item.oud];
        stand.kanalen[item.naam] = { id: channel?.id ?? oud?.id ?? null, ...nu };
        return channel;
      };
      try {
        if (beginpunt && !vast) return onthoud(bestaand);
        if (!meedoen('kanalen') && !(keuze === 'logs' && nu.groep === '» Team')) return bestaand;
        if (!bestaand) {
          if (oud && !vast && keuze !== 'logs') return null; // zelf verwijderd: niet terugzetten
          const channel = await guild.channels.create({
            name: naam, type, parent: parent?.channel?.id, reason,
            permissionOverwrites: lijst.map(({ id, allow, deny }) => ({ id, allow: eigen(allow), deny: eigen(deny) })),
            ...(nu.topic && { topic: nu.topic }), ...(nu.traag && { rateLimitPerUser: nu.traag }),
          });
          channels.set(channel.id, channel);
          if (type !== CATEGORY) await channel.setPosition(plek).catch(() => {});
          nieuw.push(label);
          return onthoud(channel);
        }

        const anders = (veld) => vast || !oud || oud[veld] !== nu[veld];
        const changes = {};
        if (anders('naam') && bestaand.name !== naam) changes.name = naam;
        if (anders('topic') && type === TEXT && (bestaand.topic ?? null) !== nu.topic) changes.topic = nu.topic;
        if (anders('traag') && type === TEXT && (bestaand.rateLimitPerUser ?? 0) !== nu.traag) changes.rateLimitPerUser = nu.traag;
        if (anders('groep') && parent?.channel && bestaand.parentId !== parent.channel.id) changes.parent = parent.channel.id;
        let gedaan = Object.keys(changes).length > 0;
        if (gedaan) await bestaand.edit({ ...changes, lockPermissions: false, reason });

        for (const { id, allow = [], deny = [] } of lijst) {
          const was = oud?.rechten?.[id];
          if (!vast && was && String(was) === String(nu.rechten[id])) continue;
          const eerder = was ? BigInt(was[0]) | BigInt(was[1]) : 0n;
          const waarden = {};
          for (const [recht, bit] of Object.entries(P)) {
            if (!botRechten.has(bit)) continue;
            if (allow.includes(bit)) waarden[recht] = true;
            else if (deny.includes(bit)) waarden[recht] = false;
            else if (eerder & bit) waarden[recht] = null; // hoort er niet meer bij
          }
          const staat = bestaand.permissionOverwrites.cache.get(id);
          const klopt = Object.entries(waarden).every(([recht, waarde]) => (waarde === null
            ? !staat?.allow.has(P[recht]) && !staat?.deny.has(P[recht])
            : staat?.[waarde ? 'allow' : 'deny'].has(P[recht])));
          if (klopt) continue;
          await bestaand.permissionOverwrites.edit(id, waarden, { reason });
          gedaan = true;
        }
        if (gedaan) gewijzigd.push(label);
        return onthoud(bestaand);
      } catch (error) {
        mislukt(label, error);
        return bestaand;
      }
    };

    const result = {};
    const volgorde = [];
    let vorigeGroep = null;
    for (const groep of INDELING) {
      const category = await zorgVoor(groep, CATEGORY, null, vorigeGroep);
      vorigeGroep = category ?? vorigeGroep;
      if (category) volgorde.push({ channel: category.id, position: volgorde.length });
      let vorige = null;
      for (const [index, item] of groep.kanalen.entries()) {
        const channel = await zorgVoor(item, item.type ?? TEXT, { naam: groep.naam, channel: category }, vorige, index);
        if (!channel) continue;
        vorige = channel;
        result[item.naam] = channel;
        volgorde.push({ channel: channel.id, position: index });
      }
    }
    // De volgorde van de hele server zetten we alleen als daar echt om gevraagd is, of bij een nieuwe server.
    if (opnieuw('kanalen') || (!bewaard && !beginpunt)) await guild.channels.setPositions(volgorde).catch((error) => mislukt('Volgorde', error));

    // Koppel de functies van de bot aan kanalen die er net bij zijn gekomen.
    const netGemaakt = (naam) => nieuw.some((label) => label.endsWith(`・${naam}`)) || keuze === 'alles';
    if (result['Leden:'] && netGemaakt('Leden:')) {
      const counters = await getServerCounters(client, guild.id);
      if (!counters.some((c) => c.channelId === result['Leden:'].id)) {
        await saveServerCounters(client, guild.id, [...counters, {
          id: `${Date.now()}`, type: 'members', channelId: result['Leden:'].id, guildId: guild.id, createdAt: new Date().toISOString(), enabled: true,
        }]).catch((error) => mislukt('Ledenteller', error));
      }
    }
    if (result.tellen && netGemaakt('tellen')) {
      const config = await getCountingGameConfig(client, guild.id);
      if (!config?.enabled || !channels.has(config.channelId)) await activateCountingGame(client, guild.id, result.tellen.id).catch((error) => mislukt('Telspel', error));
    }
    if (result['nieuw kanaal'] && netGemaakt('nieuw kanaal')) {
      const config = await getConfiguration(client, guild.id);
      if (!config.triggerChannels?.length) {
        await initializeJoinToCreate(client, guild.id, result['nieuw kanaal'].id, {
          nameTemplate: "🔊 {display_name}'s kanaal", userLimit: 0, bitrate: 64000, categoryId: result['nieuw kanaal'].parentId,
        }).catch((error) => mislukt('Nieuw kanaal', error));
      }
    }

    if (result.regels) {
      const paneel = regelsPaneel(result.support?.id);
      await deel('regels', 'kanalen', 'Regels', [paneel.components, result.regels.id], async () => {
        const sleutel = `guild:${guild.id}:regelspaneel`;
        await client.db.set(sleutel, (await plaatsOfVernieuw(result.regels, await client.db.get(sleutel, null), paneel)).id);
      });
    }
    if (result.cmds) {
      await deel('levelmeldingen', 'kanalen', 'Levelmeldingen in cmds', [result.cmds.id], async () => {
        await saveLevelingConfig(client, guild.id, { ...await getLevelingConfig(client, guild.id), levelUpChannel: result.cmds.id });
      });
    }

    await deel('logs', 'logs', 'Logkanalen', LOGKANALEN.map(({ naam, soorten }) => [naam, soorten, result[naam]?.id ?? null]), async () => {
      await bewaarLogkanalen(client, guild.id, result);
      const config = await getGuildConfig(client, guild.id);
      if (result['ticket-logs'] && config.ticketLogsChannelId !== result['ticket-logs'].id) {
        await setGuildConfig(client, guild.id, { ...config, ticketLogsChannelId: result['ticket-logs'].id });
      }
    });
    if (result.verificatie || !bewaard) {
      await deel('verificatie', 'verificatie', 'Verificatie', [verificatiePaneel(result.regels?.id).components, String(LEDENRECHTEN.bitfield), result.verificatie?.id ?? null],
        () => zetPoortAan(client, guild, { channel: result.verificatie, regels: result.regels, lid, mod }));
    }
    await deel('rollenmenu', 'rollen', 'Rollenmenu', [MELDINGEN, KLEUREN, rollenPaneel().components, result.rollen?.id ?? null], async () => {
      await zorgVoorMenurollen(client, guild);
      await ordenRollen(client, guild, mod ?? bot.roles.highest, await eigenRolIds(client, guild.id));
      const sleutel = `guild:${guild.id}:rollenpaneel`;
      if (result.rollen) await client.db.set(sleutel, (await plaatsOfVernieuw(result.rollen, await client.db.get(sleutel, null), rollenPaneel())).id);
    });
    // Glimmende kleuren, per rol bijgehouden: een kleur die iemand later zelf kiest, blijft staan.
    if (meedoen('rollen')) {
      const kleurIds = await kleurRollen(client, guild.id);
      const booster = guild.roles.cache.find((r) => r.tags?.premiumSubscriberRole);
      const wie = { ...staff, ...rollen, lid, booster, bot: mod, ...Object.fromEntries(Object.entries(kleurIds).map(([naam, id]) => [naam, guild.roles.cache.get(id)])) };
      let aantal = 0;
      for (const sleutel of Object.keys(STIJLEN)) {
        const role = wie[sleutel];
        if (!role) continue;
        const colors = rolKleuren(guild, sleutel);
        const hash = vingerafdruk([role.id, colors]);
        if (!opnieuw('rollen') && stand.delen[`stijl:${sleutel}`] === hash) continue;
        try {
          if (!beginpunt || opnieuw('rollen')) { await role.edit({ colors, reason }); aantal++; }
          stand.delen[`stijl:${sleutel}`] = hash;
        } catch (error) {
          mislukt(`Kleur van ${role.name}`, error);
        }
      }
      if (aantal) {
        gewijzigd.push(`${kanGlimmen(guild) ? 'Glimmende kleuren' : 'Kleuren'} voor ${aantal} rollen`);
        await ordenRollen(client, guild, mod ?? bot.roles.highest, await eigenRolIds(client, guild.id)).catch((error) => mislukt('Volgorde van de rollen', error));
      }
    }
    if (result.support) {
      await deel('tickets', 'tickets', 'Ticketmenu', [ticketPaneel().components, result.support.id], async () => {
        const config = await getGuildConfig(client, guild.id);
        const bericht = await plaatsOfVernieuw(result.support, config.ticketPanelChannelId === result.support.id && config.ticketPanelMessageId, ticketPaneel());
        if (config.ticketPanelMessageId !== bericht.id) {
          await setGuildConfig(client, guild.id, { ...config, ticketPanelChannelId: result.support.id, ticketPanelMessageId: bericht.id });
        }
      });
    }
    if (result['mijn-cmds']) {
      const lijst = await commandoLijst(client, guild);
      await deel('commandolijst', 'kanalen', 'Lijst met alle commando\'s', [lijst, result['mijn-cmds'].id], async () => {
        const sleutel = `guild:${guild.id}:commandolijst`;
        const oud = await client.db.get(sleutel, []) ?? [];
        const ids = [];
        for (const [i, embed] of lijst.entries()) ids.push((await plaatsOfVernieuw(result['mijn-cmds'], oud[i], { embeds: [embed] })).id);
        for (const id of oud.slice(lijst.length)) await result['mijn-cmds'].messages.delete(id).catch(() => {});
        await client.db.set(sleutel, ids);
      });
    }
    await client.db.set(standSleutel, stand);
    if (result.invites && netGemaakt('invites')) await werkBordBij(client, guild);

    const regels = [];
    if (nieuw.length) regels.push('**Toegevoegd**', ...nieuw.map((naam) => `• ${naam}`));
    if (gewijzigd.length) regels.push('**Bijgewerkt**', ...gewijzigd.map((naam) => `• ${naam}`));
    if (!regels.length && !fouten.length) regels.push(beginpunt ? '✅ De server zoals hij nu is, is onthouden. Vanaf nu voeg ik alleen toe wat nieuw is.' : '✅ Er is niets nieuws. Ik heb niets veranderd.');
    if (fouten.length) regels.push('**Niet gelukt**', ...fouten.map((f) => `• ${f}`));
    await interaction.editReply({ content: regels.join('\n').slice(0, 2000) });
  },
};
