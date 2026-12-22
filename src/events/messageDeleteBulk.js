import { Events } from 'discord.js';
import { logBestanden } from '../services/bestandskopie.js';

// Bij /purge verdwijnen veel berichten tegelijk; dan loggen we alleen de berichten met foto's of bestanden.
export default {
  name: Events.MessageBulkDelete,
  async execute(messages) {
    for (const message of messages.values()) {
      if (message.guild && !message.author?.bot && message.attachments?.size) {
        await logBestanden(message, [...message.attachments.values()], 'Bestand opgeruimd');
      }
    }
  },
};
