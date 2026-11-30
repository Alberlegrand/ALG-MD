import config from '../../config.cjs';
import { setOwnerToolFromCommand } from '../assistant/ownerTools.js';

// Main command function
const anticallcommand = async (m, Matrix) => {
  const botNumber = await Matrix.decodeJid(Matrix.user.id);
  const isCreator = [botNumber, config.OWNER_NUMBER + '@s.whatsapp.net'].includes(m.sender);
  const prefix = config.PREFIX;
const cmd = m.body.startsWith(prefix) ? m.body.slice(prefix.length).split(' ')[0].toLowerCase() : '';
const text = m.body.slice(prefix.length + cmd.length).trim();

  if (cmd === 'anticall') {
    if (!isCreator) return m.reply("*❌ THIS IS AN OWNER COMMAND*");
    let responseMessage;

    if (text === 'on') {
      responseMessage = await setOwnerToolFromCommand('reject_calls', true, "Anti-Call has been enabled.");
    } else if (text === 'off') {
      responseMessage = await setOwnerToolFromCommand('reject_calls', false, "Anti-Call has been disabled.");
    } else {
      responseMessage = "Usage:\n- `anticall on`: Enable Anti-Call\n- `anticall off`: Disable Anti-Call";
    }

    try {
      await Matrix.sendMessage(m.from, { text: responseMessage }, { quoted: m });
    } catch (error) {
      console.error("Error processing your request:", error);
      await Matrix.sendMessage(m.from, { text: 'Error processing your request.' }, { quoted: m });
    }
  }
};

export default anticallcommand;
