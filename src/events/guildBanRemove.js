import { AuditLogEvent, Events } from 'discord.js';
import { logModeratie } from '../services/logkanalen.js';

export default {
  name: Events.GuildBanRemove,
  execute: (ban) => logModeratie(ban.guild, 'moderation.unban', ban.user, AuditLogEvent.MemberBanRemove, 'Ban opgeheven'),
};
