import { Events } from 'discord.js';
import { inviteWeg } from '../services/uitnodigingen.js';

export default { name: Events.InviteDelete, once: false, async execute(invite) { if (invite.guild) inviteWeg(invite); } };
