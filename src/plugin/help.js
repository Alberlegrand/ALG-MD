//Menu
import moment from 'moment-timezone';
import fs from 'fs';
import os from 'os';
import { generateWAMessageFromContent, proto, prepareWAMessageMedia } from '@whiskeysockets/baileys';
import config from '../../config.cjs';
import { sendInteractiveButtons, sendInteractiveList } from '../assistant/interactive.js';

// Get total memory and free memory in bytes
const totalMemoryBytes = os.totalmem();
const freeMemoryBytes = os.freemem();

// Define unit conversions
const byteToKB = 1 / 1024;
const byteToMB = byteToKB / 1024;
const byteToGB = byteToMB / 1024;

// Function to format bytes to a human-readable format
function formatBytes(bytes) {
  if (bytes >= Math.pow(1024, 3)) {
    return (bytes * byteToGB).toFixed(2) + ' GB';
  } else if (bytes >= Math.pow(1024, 2)) {
    return (bytes * byteToMB).toFixed(2) + ' MB';
  } else if (bytes >= 1024) {
    return (bytes * byteToKB).toFixed(2) + ' KB';
  } else {
    return bytes.toFixed(2) + ' bytes';
  }
}
// Bot Process Time
const uptime = process.uptime();
const day = Math.floor(uptime / (24 * 3600)); // Calculate days
const hours = Math.floor((uptime % (24 * 3600)) / 3600); // Calculate hours
const minutes = Math.floor((uptime % 3600) / 60); // Calculate minutes
const seconds = Math.floor(uptime % 60); // Calculate seconds

// Uptime
const uptimeMessage = `*I am alive now since ${day}d ${hours}h ${minutes}m ${seconds}s*`;
const runMessage = `*☀️ ${day} Day*\n*🕐 ${hours} Hour*\n*⏰ ${minutes} Minutes*\n*⏱️ ${seconds} Seconds*\n`;

const xtime = moment.tz("Africa/Moçambique").format("HH:mm:ss");
const xdate = moment.tz("Africa/Moçambique").format("DD/MM/YYYY");
const time2 = moment().tz("Africa/Moçambique").format("HH:mm:ss");
let pushwish = "";

if (time2 < "05:00:00") {
  pushwish = `Good Morning 🌄`;
} else if (time2 < "11:00:00") {
  pushwish = `Good Morning 🌄`;
} else if (time2 < "15:00:00") {
  pushwish = `Good Afternoon 🌅`;
} else if (time2 < "18:00:00") {
  pushwish = `Good Evening 🌃`;
} else if (time2 < "19:00:00") {
  pushwish = `Good Evening 🌃`;
} else {
  pushwish = `Good Night 🌌`;
}

const test = async (m, Matrix) => {
  let selectedListId;
  const selectedButtonId = m?.message?.templateButtonReplyMessage?.selectedId;
  const interactiveResponseMessage = m?.message?.interactiveResponseMessage;
  if (interactiveResponseMessage) {
    const paramsJson = interactiveResponseMessage.nativeFlowResponseMessage?.paramsJson;
    if (paramsJson) {
      const params = JSON.parse(paramsJson);
      selectedListId = params.id;
      // console.log(selectedListId);
    }
  }
  const selectedId = selectedListId || selectedButtonId;

  const prefix = config.PREFIX;
  const cmd = m.body.startsWith(prefix) ? m.body.slice(prefix.length).split(' ')[0].toLowerCase() : '';

  const mode = config.MODE === 'public' ? 'public' : 'private';
  const pref = config.PREFIX;

  const validCommands = ['list', 'help', 'menu'];
  const categoryIds = {
    help_view_all: 'View All Menu',
    help_download: 'Downloader Menu',
    help_group: 'Group Menu',
    help_tools: 'Tool Menu',
    help_main: 'Main Menu',
    help_owner: 'Owner Menu',
    help_ai: 'Ai Menu',
    help_search: 'Search Menu',
    help_stalk: 'Stalk Menu',
    help_converter: 'Converter Menu'
  };
  const selectedCategory = categoryIds[cmd];

  if (validCommands.includes(cmd)) {
    await Matrix.sendMessage(m.from, {
      text: `╭─────────────━┈⊷
│🤖 *${config.BOT_NAME}*
│👑 *Propriétaire :* ${config.OWNER_NAME}
│⚡ *Préfixe :* [ ${pref} ]
│🖥️ *Mode :* ${mode}
╰─────────────━┈⊷

Choisissez une catégorie dans le menu déroulant.`
    }, { quoted: m });
    await sendInteractiveButtons(Matrix, m.from, {
      text: 'Commandes rapides',
      buttons: [
        { name: 'quick_reply', buttonParamsJson: JSON.stringify({ display_text: 'ALIVE', id: `${prefix}alive` }) },
        { name: 'quick_reply', buttonParamsJson: JSON.stringify({ display_text: 'PING', id: `${prefix}ping` }) }
      ]
    });
    await sendInteractiveList(Matrix, m.from, {
      title: 'Catégories du menu',
      text: 'Sélectionnez une catégorie pour afficher ses commandes.',
      buttonText: 'Choisir une catégorie',
      sections: [{
        title: 'Toutes les catégories',
        rows: [
          { title: 'Menu complet', id: `${prefix}help_view_all` },
          { title: 'Téléchargements', id: `${prefix}help_download` },
          { title: 'Groupes', id: `${prefix}help_group` },
          { title: 'Outils', id: `${prefix}help_tools` },
          { title: 'Menu principal', id: `${prefix}help_main` },
          { title: 'Propriétaire', id: `${prefix}help_owner` },
          { title: 'Intelligence artificielle', id: `${prefix}help_ai` },
          { title: 'Recherche', id: `${prefix}help_search` },
          { title: 'Profils', id: `${prefix}help_stalk` },
          { title: 'Convertisseur', id: `${prefix}help_converter` }
        ]
      }]
    });
    return;
  }

  if (validCommands.includes(cmd)) {
    let msg = generateWAMessageFromContent(m.from, {
      viewOnceMessage: {
        message: {
          "messageContextInfo": {
            "deviceListMetadata": {},
            "deviceListMetadataVersion": 2
          },
          interactiveMessage: proto.Message.InteractiveMessage.create({
            body: proto.Message.InteractiveMessage.Body.create({
              text: `╭─────────────━┈⊷
│🪀 ʙᴏᴛ ɴᴀᴍᴇ: *${config.BOT_NAME}* 
│🪀 ᴠᴇʀꜱɪᴏɴ: 2.2.0
│🪀 ᴏᴡɴᴇʀ : *${config.OWNER_NAME}*      
│🪀 ɴᴜᴍʙᴇʀ: ${config.OWNER_NUMBER}
│🪀 ᴘʟᴀᴛғᴏʀᴍ: *${os.platform()}*
│🪀 ᴍᴏᴅᴇ: *${mode}*
│🪀 ᴘʀᴇғɪx: [${pref}]
╰─────────────━┈⊷ `
            }),
            footer: proto.Message.InteractiveMessage.Footer.create({
              text: "©POWERED BY 𝐇𝐀𝐈𝐓𝐈𝐀𝐍 𝐈𝐓 𝐆𝐫𝐨𝐮𝐩𝐬"
            }),
            header: proto.Message.InteractiveMessage.Header.create({
              ...(await prepareWAMessageMedia({ image: fs.readFileSync('./src/hitdev.jpg') }, { upload: Matrix.waUploadToServer })),
              title: ``,
              gifPlayback: true,
              subtitle: "",
              hasMediaAttachment: false
            }),
            nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
              buttons: [
                {
                  "name": "quick_reply",
                  "buttonParamsJson": JSON.stringify({
                    display_text: "ALIVE",
                    id: `${prefix}alive`
                  })
                },
                {
                  "name": "quick_reply",
                  "buttonParamsJson": JSON.stringify({
                    display_text: "PING",
                    id: `${prefix}ping`
                  })
                },
                {
                  "name": "single_select",
                  "buttonParamsJson": `{"title":"𝚻𝚫𝚸 𝐅𝚯𝚪 𝚯𝚸𝚵𝚴 𝚳𝚵𝚴𝐔",
                 "sections":
                   [{
                    "title":"*️𝐇𝐀𝐈𝐓𝐈𝐀𝐍 𝐈𝐓 𝐆𝐫𝐨𝐮𝐩𝐬 ALLMENU️*",
                    "highlight_label":"️ALLMENU️",
                    "rows":[
                      {
                       "header":"",
                       "title":"*ALL MENU*",
                       "description":"️𝐇𝐀𝐈𝐓𝐈𝐀𝐍 𝐈𝐓 𝐆𝐫𝐨𝐮𝐩𝐬 ALLMENU️",
                       "id":"View All Menu"
                      },
                      {
                        "header":"",
                        "title":"*DOWNLOAD MENU*",
                        "description":"️𝐇𝐀𝐈𝐓𝐈𝐀𝐍 𝐈𝐓 𝐆𝐫𝐨𝐮𝐩𝐬 ALL DOWNLOAD FEATURES️",
                        "id":"Downloader Menu"
                      },
                      {
                        "header":"",
                        "title":"*GROUP MENU*",
                        "description":"️FEATURES THAT ARE ONLY AVILABLE FOR GROUP️",
                        "id":"Group Menu"
                      },
                      {
                        "header":"",
                        "title":"*TOOL MENU*",
                        "description":"️𝐇𝐀𝐈𝐓𝐈𝐀𝐍 𝐈𝐓 𝐆𝐫𝐨𝐮𝐩𝐬 TOOL MENU️",
                        "id":"Tool Menu"
                      },
                      {
                        "header":"",
                        "title":"*MAIN MENU*",
                        "description":"️𝐇𝐀𝐈𝐓𝐈𝐀𝐍 𝐈𝐓 𝐆𝐫𝐨𝐮𝐩𝐬 MAIN MENU️ ",
                        "id":"Main Menu"
                      },
                     {
                        "header":"",
                        "title":"*OWNER MENU*",
                        "description":"️FEATURES THAT ARE ONLY FOR MY OWNER️",
                        "id":"Owner Menu"
                      },
                      {
                        "header":"",
                        "title":"*AI MENU*",
                        "description":"️𝐇𝐀𝐈𝐓𝐈𝐀𝐍 𝐈𝐓 𝐆𝐫𝐨𝐮𝐩𝐬 SHOW ME AI MENU️",
                        "id":"Ai Menu"
                      },
                      {
                        "header":"",
                        "title":"*SEARCH MENU*",
                        "description":"️𝐇𝐀𝐈𝐓𝐈𝐀𝐍 𝐈𝐓 𝐆𝐫𝐨𝐮𝐩𝐬 SHOW ME SEARCH MENU ️ ",
                        "id":"Search Menu"
                      },
                      {
                        "header":"",
                        "title":"*STALK MENU*",
                        "description":"️𝐇𝐀𝐈𝐓𝐈𝐀𝐍 𝐈𝐓 𝐆𝐫𝐨𝐮𝐩𝐬 SHOW ME STALK MENU️",
                        "id":"Stalk Menu"
                      },
                      {
                        "header":"",
                        "title":"*CONVERTER MENU*",
                        "description":"️𝐇𝐀𝐈𝐓𝐈𝐀𝐍 𝐈𝐓 𝐆𝐫𝐨𝐮𝐩𝐬 SHOW ME CONVERTER MENU️",
                        "id":"Converter Menu"
                      }
                    ]}
                  ]}`
                },
              ],
            }),
            contextInfo: {
              quotedMessage: m.message,
              mentionedJid: [m.sender],
              forwardingScore: 999,
              isForwarded: true,
              forwardedNewsletterMessageInfo: {
                newsletterJid: '120363321472746562@newsletter',
                newsletterName: "𝐇𝐀𝐈𝐓𝐈𝐀𝐍 𝐈𝐓 𝐆𝐫𝐨𝐮𝐩𝐬",
                serverMessageId: 143
              }
            }
          }),
        },
      },
    }, {});

    await Matrix.relayMessage(msg.key.remoteJid, msg.message, {
      messageId: msg.key.id
    });
  }
  if (selectedId == "View All Menu" || selectedCategory === "View All Menu") {
    const str = `hey ${m.pushName} ${pushwish}
╭─────────────━┈⊷
│🪀 ʙᴏᴛ ɴᴀᴍᴇ: *${config.BOT_NAME}* 
│🪀 ᴠᴇʀꜱɪᴏɴ: 2.2.0
│🪀 ᴏᴡɴᴇʀ : *${config.OWNER_NAME}*      
│🪀 ɴᴜᴍʙᴇʀ: ${config.OWNER_NUMBER}
│🪀 ᴘʟᴀᴛғᴏʀᴍ: *${os.platform()}*
│🪀 ᴍᴏᴅᴇ: *${mode}*
│🪀 ᴘʀᴇғɪx: [${pref}]
╰─────────────━┈⊷ 
╭━❮ 𝙲𝙾𝙽𝚅𝙴𝚁𝚃𝙴𝚁 ❯━╮
✰ ${prefix}ATTP
✰ ${prefix}ATTP2
✰ ${prefix}ATTP3
✰ ${prefix}EBINARY
✰ ${prefix}DBINARY
✰ ${prefix}EMOJIMIX
✰ ${prefix}MP3
╰━━━━━━━━━━━━━━━⪼
╭━❮ 𝙰𝙸 ❯━╮
✰ ${prefix}AI
✰ ${prefix}BUG
✰ ${prefix}REPORT
✰ ${prefix}GPT
✰ ${prefix}DALLE
✰ ${prefix}REMINI
✰ ${prefix}GEMINI
╰━━━━━━━━━━━━━━━⪼
╭━❮ 𝚃𝙾𝙾𝙻 ❯━╮
✰ ${prefix}CALCULATOR
✰ ${prefix}TEMPMAIL
✰ ${prefix}CHECKMAIL
✰ ${prefix}TRT
✰ ${prefix}TTS
╰━━━━━━━━━━━━━━━⪼
╭━❮ 𝙶𝚁𝙾𝚄𝙿 ❯━╮
✰ ${prefix}LINKGROUP
✰ ${prefix}SETPPGC
✰ ${prefix}SETNAME
✰ ${prefix}SETDESC
✰ ${prefix}GROUP
✰ ${prefix}GCSETTING
✰ ${prefix}WELCOME
✰ ${prefix}ADD
✰ ${prefix}KICK
✰ ${prefix}HIDETAG
✰ ${prefix}TAGALL
✰ ${prefix}ANTILINK
✰ ${prefix}ANTITOXIC
✰ ${prefix}PROMOTE
✰ ${prefix}DEMOTE
✰ ${prefix}GETBIO
╰━━━━━━━━━━━━━━━⪼
╭━❮ 𝙳𝙾𝚆𝙽𝙻𝙾𝙰𝙳 ❯━╮
✰ ${prefix}APK
✰ ${prefix}FACEBOOK
✰ ${prefix}MEDIAFIRE 
✰ ${prefix}PINTERESTDL
✰ ${prefix}GITCLONE
✰ ${prefix}GDRIVE
✰ ${prefix}INSTA
✰ ${prefix}YTMP3
✰ ${prefix}YTMP4
✰ ${prefix}PLAY
✰ ${prefix}SONG
✰ ${prefix}VIDEO
✰ ${prefix}YTMP3DOC
✰ ${prefix}YTMP4DOC
✰ ${prefix}TIKTOK
╰━━━━━━━━━━━━━━━⪼
╭━❮ 𝚂𝙴𝙰𝚁𝙲𝙷 ❯━╮
✰ ${prefix}PLAY 
✰ ${prefix}YTS
✰ ${prefix}IMDB
✰ ${prefix}GOOGLE
✰ ${prefix}GIMAGE
✰ ${prefix}PINTEREST
✰ ${prefix}WALLPAPER
✰ ${prefix}WIKIMEDIA
✰ ${prefix}YTSEARCH 
✰ ${prefix}RINGTONE
✰ ${prefix}LYRICS
╰━━━━━━━━━━━━━━━⪼
╭━❮ 𝙼𝙰𝙸𝙽 ❯━╮
✰ ${prefix}PING
✰ ${prefix}ALIVE
✰ ${prefix}OWNER
✰ ${prefix}MENU
✰ ${prefix}INFOBOT
╰━━━━━━━━━━━━━━━⪼
╭━❮ 𝙾𝚆𝙽𝙴𝚁 ❯━╮
✰ ${prefix}JOIN
✰ ${prefix}LEAVE
✰ ${prefix}BLOCK
✰ ${prefix}UNBLOCK
✰ ${prefix}SETPPBOT
✰ ${prefix}ANTICALL
✰ ${prefix}SETSTATUS
✰ ${prefix}SETNAMEBOT
✰ ${prefix}AUTOTYPING
✰ ${prefix}ALWAYSONLINE
✰ ${prefix}AUTOREAD
✰ ${prefix}AUTOVIEW
✰ ${prefix}STATUSAUTO
✰ ${prefix}ADDSTATUS
╰━━━━━━━━━━━━━━━⪼
╭━❮ 𝚂𝚃𝙰𝙻𝙺 ❯━╮
✰ ${prefix}TRUECALLER
✰ ${prefix}INSTASTALK
✰ ${prefix}GITHUBSTALK
╰━━━━━━━━━━━━━━━⪼
   `;
    let fgg = {
      key: {
        fromMe: false,
        participant: `0@s.whatsapp.net`,
        remoteJid: "status@broadcast"
      },
      message: {
        contactMessage: {
          displayName: `𝐇𝐀𝐈𝐓𝐈𝐀𝐍 𝐈𝐓 𝐆𝐫𝐨𝐮𝐩𝐬`,
          vcard: `BEGIN:VCARD\nVERSION:3.0\nN:;a,;;;\nFN:'𝐇𝐀𝐈𝐓𝐈𝐀𝐍 𝐈𝐓 𝐆𝐫𝐨𝐮𝐩𝐬'\nitem1.TEL;waid=${m.sender.split("@")[0]
            }:${m.sender.split("@")[0]
            }\nitem1.X-ABLabel:Ponsel\nEND:VCARD`
        }
      }
    };
    let { key } = await Matrix.sendMessage(m.from, {
      image: fs.readFileSync('./src/hitdev.jpg'),
      caption: str,
      contextInfo: {
        mentionedJid: [m.sender],
        forwardingScore: 999,
        isForwarded: true,
        forwardedNewsletterMessageInfo: {
          newsletterJid: '120363321472746562@newsletter',
          newsletterName: "𝐇𝐀𝐈𝐓𝐈𝐀𝐍 𝐈𝐓 𝐆𝐫𝐨𝐮𝐩𝐬",
          serverMessageId: 143
        }
      }
    }, {
      quoted: fgg
    });
  }
  if (selectedId == "Downloader Menu" || selectedCategory === "Downloader Menu") {
    const str = `
╭━❮  DOWNLOAD  ❯━╮
✰ ${prefix}APK
✰ ${prefix}FACEBOOK 
✰ ${prefix}MEDIAFIRE 
✰ ${prefix}PINTERESTDL 
✰ ${prefix}GITCLONE 
✰ ${prefix}GDRIVE 
✰ ${prefix}INSTA 
✰ ${prefix}YTMP3
✰ ${prefix}YTMP4
✰ ${prefix}PLAY
✰ ${prefix}SONG
✰ ${prefix}VIDEO
✰ ${prefix}YTMP3DOC
✰ ${prefix}YTMP4DOC
✰ ${prefix}TIKTOK 
╰━━━━━━━━━━━━━━━⪼`
    await Matrix.sendMessage(m.from, {
      image: fs.readFileSync('./src/hitdev.jpg'),
      caption: str,
      contextInfo: {
        mentionedJid: [m.sender],
        forwardingScore: 999,
        isForwarded: true,
        forwardedNewsletterMessageInfo: {
          newsletterJid: '120363321472746562@newsletter',
          newsletterName: "𝐇𝐀𝐈𝐓𝐈𝐀𝐍 𝐈𝐓 𝐆𝐫𝐨𝐮𝐩𝐬",
          serverMessageId: 143
        }
      }
    }, {
      quoted: m
    });
  }

  if (selectedId == "Group Menu" || selectedCategory === "Group Menu") {
    if (!m.isGroup || !m.isGroupAdmin) {
      return m.reply("🔒 Cette catégorie est réservée aux administrateurs d’un groupe.");
    }
    const str = `
╭━❮  GRUOP  ❯━╮
✰ ${prefix}LINKGROUP 
✰ ${prefix}SETPPGC 
✰ ${prefix}SETNAME 
✰ ${prefix}SETDESC 
✰ ${prefix}GROUP
✰ ${prefix}WELCOME
✰ ${prefix}ADD
✰ ${prefix}KICK
✰ ${prefix}HIDETAG 
✰ ${prefix}TAGALL
✰ ${prefix}ANTILINK 
✰ ${prefix}ANTITOXIC 
✰ ${prefix}PROMOTE 
✰ ${prefix}DEMOTE 
✰ ${prefix}GETBIO 
╰━━━━━━━━━━━━━━━⪼
     `
    await Matrix.sendMessage(m.from, {
      image: fs.readFileSync('./src/hitdev.jpg'),
      caption: str,
      contextInfo: {
        mentionedJid: [m.sender],
        forwardingScore: 9999,
        isForwarded: true,
      }
    }, {
      quoted: m
    });
  }

  if (selectedId == "Main Menu" || selectedCategory === "Main Menu") {
    const str = `

╭━❮  MAIN  ❯━╮
✰ ${prefix}PING
✰ ${prefix}ALIVE
✰ ${prefix}OWNER
✰ ${prefix}MENU
✰ ${prefix}INFOBOT
╰━━━━━━━━━━━━━━━⪼`
    await Matrix.sendMessage(m.from, {
      image: fs.readFileSync('./src/hitdev.jpg'),
      caption: str,
      contextInfo: {
        mentionedJid: [m.sender],
        forwardingScore: 999,
        isForwarded: true,
        forwardedNewsletterMessageInfo: {
          newsletterJid: '120363321472746562@newsletter',
          newsletterName: "𝐇𝐀𝐈𝐓𝐈𝐀𝐍 𝐈𝐓 𝐆𝐫𝐨𝐮𝐩𝐬",
          serverMessageId: 143
        }
      }
    }, {
      quoted: m
    });
  }

  if (selectedId == "Owner Menu" || selectedCategory === "Owner Menu") {
    const str = `
╭━❮  OWNER  ❯━╮
✰ ${prefix}JOIN
✰ ${prefix}LEAVE
✰ ${prefix}BLOCK
✰ ${prefix}UNBLOCK 
✰ ${prefix}BCGROUP
✰ ${prefix}BCALL
✰ ${prefix}SETPPBOT 
✰ ${prefix}ANTICALL
✰ ${prefix}SETSTATUS 
✰ ${prefix}SETNAMEBOT 
✰ ${prefix}AUTOTYPING 
✰ ${prefix}ALWAYSONLINE 
✰ ${prefix}AUTOREAD
✰ ${prefix}AUTOVIEW 
✰ ${prefix}STATUSAUTO
✰ ${prefix}ADDSTATUS
╰━━━━━━━━━━━━━━━⪼`
    await Matrix.sendMessage(m.from, {
      image: fs.readFileSync('./src/hitdev.jpg'),
      caption: str,
      contextInfo: {
        mentionedJid: [m.sender],
        forwardingScore: 999,
        isForwarded: true,
        forwardedNewsletterMessageInfo: {
          newsletterJid: '120363321472746562@newsletter',
          newsletterName: "𝐇𝐀𝐈𝐓𝐈𝐀𝐍 𝐈𝐓 𝐆𝐫𝐨𝐮𝐩𝐬",
          serverMessageId: 143
        }
      }
    }, {
      quoted: m
    });
  }

  if (selectedId == "Search Menu" || selectedCategory === "Search Menu") {
    const str = `
╭━❮  SEARCH  ❯━╮
✰ ${prefix}PLAY
✰ ${prefix}YTS
✰ ${prefix}IMDB
✰ ${prefix}GOOGLE
✰ ${prefix}GIMAGE
✰ ${prefix}PINTEREST 
✰ ${prefix}WALLPAPER 
✰ ${prefix}WIKIMEDIA 
✰ ${prefix}YTSEARCH 
✰ ${prefix}RINGTONE 
✰ ${prefix}LYRICS
╰━━━━━━━━━━━━━━━⪼`
    await Matrix.sendMessage(m.from, {
      image: fs.readFileSync('./src/hitdev.jpg'),
      caption: str,
      contextInfo: {
        mentionedJid: [m.sender],
        forwardingScore: 999,
        isForwarded: true,
        forwardedNewsletterMessageInfo: {
          newsletterJid: '120363321472746562@newsletter',
          newsletterName: "𝐇𝐀𝐈𝐓𝐈𝐀𝐍 𝐈𝐓 𝐆𝐫𝐨𝐮𝐩𝐬",
          serverMessageId: 143
        }
      }
    }, {
      quoted: m
    });
  }
  if (selectedId == "Stalk Menu" || selectedCategory === "Stalk Menu") {
    const str = `
╭━❮  STALK  ❯━╮
✰ ${prefix}NOWA
✰ ${prefix}TRUECALLER 
✰ ${prefix}INSTASTALK 
✰ ${prefix}GITHUBSTALK 
╰━━━━━━━━━━━━━━━⪼`
    await Matrix.sendMessage(m.from, {
      image: fs.readFileSync('./src/hitdev.jpg'),
      caption: str,
      contextInfo: {
        mentionedJid: [m.sender],
        forwardingScore: 999,
        isForwarded: true,
        forwardedNewsletterMessageInfo: {
          newsletterJid: '120363321472746562@newsletter',
          newsletterName: "𝐇𝐀𝐈𝐓𝐈𝐀𝐍 𝐈𝐓 𝐆𝐫𝐨𝐮𝐩𝐬",
          serverMessageId: 143
        }
      }
    }, {
      quoted: m
    });
  }

  if (selectedId == "Tool Menu" || selectedCategory === "Tool Menu") {
    const str = `
╭━❮  TOOL  ❯━╮
✰ ${prefix}CALCULATOR 
✰ ${prefix}TEMPMAIL 
✰ ${prefix}CHECKMAIL 
✰ ${prefix}INFO
✰ ${prefix}TRT
✰ ${prefix}TTS
╰━━━━━━━━━━━━━━━⪼`
    await Matrix.sendMessage(m.from, {
      image: fs.readFileSync('./src/hitdev.jpg'),
      caption: str,
      contextInfo: {
        mentionedJid: [m.sender],
        forwardingScore: 999,
        isForwarded: true,
        forwardedNewsletterMessageInfo: {
          newsletterJid: '120363321472746562@newsletter',
          newsletterName: "𝐇𝐀𝐈𝐓𝐈𝐀𝐍 𝐈𝐓 𝐆𝐫𝐨𝐮𝐩𝐬",
          serverMessageId: 143
        }
      }
    }, {
      quoted: m
    });
  }

  if (selectedId == "Ai Menu" || selectedCategory === "Ai Menu") {
    const str = `
╭━❮  AI  ❯━╮
✰ ${prefix}AI
✰ ${prefix}BUG
✰ ${prefix}REPORT
✰ ${prefix}GPT
✰ ${prefix}DALLLE
✰ ${prefix}REMINI
✰ ${prefix}GEMINI
╰━━━━━━━━━━━━━━━⪼`
    await Matrix.sendMessage(m.from, {
      image: fs.readFileSync('./src/hitdev.jpg'),
      caption: str,
      contextInfo: {
        mentionedJid: [m.sender],
        forwardingScore: 999,
        isForwarded: true,
        forwardedNewsletterMessageInfo: {
          newsletterJid: '120363321472746562@newsletter',
          newsletterName: "𝐇𝐀𝐈𝐓𝐈𝐀𝐍 𝐈𝐓 𝐆𝐫𝐨𝐮𝐩𝐬",
          serverMessageId: 143
        }
      }
    }, {
      quoted: m
    });
  }

  if (selectedId == "Converter Menu" || selectedCategory === "Converter Menu") {
    const str = `
╭━❮  CONVERTER  ❯━╮
✰ ${prefix}ATTP
✰ ${prefix}ATTP2 
✰ ${prefix}ATTP3 
✰ ${prefix}EBINARY 
✰ ${prefix}DBINARY 
✰ ${prefix}EMOJIMIX 
✰ ${prefix}MP3
╰━━━━━━━━━━━━━━━⪼
     `
    await Matrix.sendMessage(m.from, {
      image: fs.readFileSync('./src/hitdev.jpg'),
      caption: str,
      contextInfo: {
        mentionedJid: [m.sender],
        forwardingScore: 999,
        isForwarded: true,
        forwardedNewsletterMessageInfo: {
          newsletterJid: '120363321472746562@newsletter',
          newsletterName: "𝐇𝐀𝐈𝐓𝐈𝐀𝐍 𝐈𝐓 𝐆𝐫𝐨𝐮𝐩𝐬",
          serverMessageId: 143
        }
      }
    }, {
      quoted: m
    });
  }
};

export default test;
