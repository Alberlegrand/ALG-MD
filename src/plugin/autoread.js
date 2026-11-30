import config from '../../config.cjs';
import { setOwnerToolFromCommand } from '../assistant/ownerTools.js';

const autoreadCommand = async (m, Matrix) => {
  const botNumber = await Matrix.decodeJid(Matrix.user.id);
  const isCreator = [botNumber, config.OWNER_NUMBER + '@s.whatsapp.net'].includes(m.sender);
  const prefix = config.PREFIX;
const cmd = m.body.startsWith(prefix) ? m.body.slice(prefix.length).split(' ')[0].toLowerCase() : '';
const text = m.body.slice(prefix.length + cmd.length).trim();

  if (cmd === 'autoread') {
    if (!isCreator) return m.reply("*💓 THIS IS AN OWNER COMMAND*");
    let responseMessage;

    if (text === 'on') {
      responseMessage = await setOwnerToolFromCommand('auto_read', true, "Auto-Read has been enabled.");
    } else if (text === 'off') {
      responseMessage = await setOwnerToolFromCommand('auto_read', false, "Auto-Read has been disabled.");
    } else {
      responseMessage = "Usage:\n- `autoread on`: Enable Auto-Read\n- `autoread off`: Disable Auto-Read";
    }

    try {
      await Matrix.sendMessage(m.from, { text: responseMessage }, { quoted: m });
    } catch (error) {
      console.error("Error processing your request:", error);
      await Matrix.sendMessage(m.from, { text: 'Error processing your request.' }, { quoted: m });
    }
  }
};

export default autoreadCommand;
