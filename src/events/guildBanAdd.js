import { AuditLogEvent, Events } from 'discord.js';
import { logModeratie } from '../services/logkanalen.js';

export default {
  name: Events.GuildBanAdd,
  execute: (ban) => logModeratie(ban.guild, 'moderation.ban', ban.user, AuditLogEvent.MemberBanAdd, 'Lid verbannen'),
};
