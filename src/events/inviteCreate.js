import { Events } from 'discord.js';
import { inviteErbij } from '../services/uitnodigingen.js';

export default { name: Events.InviteCreate, once: false, async execute(invite) { if (invite.guild) inviteErbij(invite); } };
