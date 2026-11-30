import config from '../../config.cjs';
import openrouter from '../assistant/openrouter.js';
import conversationObserver from '../assistant/conversationObserver.js';
import learner from '../assistant/learner.js';
import { GoogleGenerativeAI } from '@google/generative-ai';

const gpt = async (m, Matrix) => {
    const prefix = config.PREFIX || '.';
    const commandRegex = new RegExp(`^${prefix}\\s*(\\S+)`, 'i');
    const match = m.body.match(commandRegex);

    const cmd = match ? match[1].toLowerCase() : '';
    const prompt = match ? m.body.slice(match[0].length).trim() : '';

    const validCommands = ['ai', 'gpt', 'chatgpt', 'deepseek', 'claude', 'openrouter', 'alg'];

    if (!validCommands.includes(cmd)) return;

    if (!prompt) {
        await Matrix.sendMessage(m.from, {
            text: `💡 *Utilisation de la commande :*\n\`${prefix}${cmd} <votre question ou prompt>\`\n\n*Exemple :* \`${prefix}${cmd} faire un résumé de mes discussions de cette semaine\``
        }, { quoted: m });
        return;
    }

    try {
        await m.React("🧠");

        let responseText = "";
        let usedModel = "";

        // Détection si la demande porte sur les discussions, messages, résumés ou contacts
        const isDiscussionQuery = /(résum|discut|discussion|message|contact|parl|cette semaine|aujourd'hui|hier|semaine|qui a dit|qu'a dit|alberno|berny)/i.test(prompt);

        let discussionContext = "";
        if (isDiscussionQuery) {
            // 1. Recherche si un contact spécifique est mentionné
            let foundSpecific = false;
            for (const chat of conversationObserver.chats.values()) {
                if (chat.name && prompt.toLowerCase().includes(chat.name.toLowerCase())) {
                    const formatted = conversationObserver.getFormattedChat(chat.jid, 50);
                    if (formatted) {
                        discussionContext = `\n\n[MESSAGES ENREGISTRÉS DANS LA DISCUSSION AVEC ${chat.name}]:\n${formatted}`;
                        foundSpecific = true;
                        break;
                    }
                }
            }

            // 2. Sinon, injecter le panorama global des discussions (jusqu'à 7 jours / 168h)
            if (!foundSpecific) {
                const hours = /(semaine|cette semaine|7 jours)/i.test(prompt) ? 168 : 48;
                const recentDiscussions = conversationObserver.getGlobalRecentMessages(hours, 25);
                if (recentDiscussions && recentDiscussions.length > 0) {
                    discussionContext = `\n\n[HISTORIQUE DES DISCUSSIONS WHATSAPP OBSERVÉES (${hours}h)]:\n` +
                        recentDiscussions.map(d => `Discussion avec ${d.chatName} (${d.isGroup ? 'Groupe' : 'Privé'}):\n${d.messages}`).join('\n\n');
                } else {
                    discussionContext = `\n\n[NOTE DE L'OBSERVATEUR]: Aucun message n'a encore été enregistré dans le buffer pour cette période.`;
                }
            }
        }

        const baseSystemPrompt = `Tu es l'assistant personnel exécutif et copilote de Berny sur WhatsApp (ALG-MD).
Tu disposes d'un accès direct aux discussions et messages enregistrés sur son compte WhatsApp.
Lorsque des discussions sont fournies ci-dessous, utilise-les pour répondre avec une grande précision, clarté et bienveillance aux questions de Berny (synthèses, points clés, personnes avec qui il a échangé, décisions et rappels).
Ne dis JAMAIS que tu n'as pas accès à ses discussions ou que tu ne conserves pas la mémoire, car tu as l'historique fourni ci-dessous.${discussionContext}`;

        const dynamicSystemPrompt = learner.buildSystemInstruction(m.from, baseSystemPrompt);

        // 1. Si OpenRouter est configuré
        if (openrouter.isConfigured()) {
            let modelToUse = null;
            if (cmd === 'deepseek') modelToUse = 'deepseek/deepseek-chat';
            else if (cmd === 'claude') modelToUse = 'anthropic/claude-3.5-sonnet';
            else if (cmd === 'gpt' || cmd === 'chatgpt') modelToUse = 'openai/gpt-4o';

            try {
                const res = await openrouter.chat({
                    messages: [{ role: 'user', content: prompt }],
                    systemPrompt: dynamicSystemPrompt,
                    model: modelToUse
                });
                responseText = res.content;
                usedModel = res.model;
            } catch (openRouterErr) {
                console.warn("Échec OpenRouter, tentative fallback Gemini:", openRouterErr.message);
            }
        }

        // 2. Fallback automatique sur Google Gemini si OpenRouter n'est pas configuré ou en cas d'erreur
        if (!responseText) {
            const geminiKey = config.GEMINI_KEY || process.env.GEMINI_KEY || process.env.GEMINI_API_KEY;
            if (!geminiKey && !openrouter.isConfigured()) {
                await Matrix.sendMessage(m.from, {
                    text: `⚠️ *Aucune clé IA configurée dans .env !*\n\nPour utiliser cette commande, ajoutez dans votre fichier *.env* :\n` +
                          `• Soit votre clé OpenRouter : \`OPENROUTER_KEY=sk-or-...\` (accès à DeepSeek, Claude, GPT-4o)\n` +
                          `• Soit votre clé Gemini gratuite : \`GEMINI_KEY=AIza...\``
                }, { quoted: m });
                return;
            }

            if (geminiKey) {
                const genAI = new GoogleGenerativeAI(geminiKey);
                const model = genAI.getGenerativeModel({
                    model: config.AI_MODEL || "gemini-3.5-flash",
                    systemInstruction: dynamicSystemPrompt
                });
                const res = await model.generateContent(prompt);
                responseText = res.response.text();
                usedModel = config.AI_MODEL || "gemini-3.5-flash";
            }
        }

        if (responseText) {
            const formattedReply = `🤖 *${config.AI_ASSISTANT_NAME || "ALG Assistant"}* (${usedModel})\n\n${responseText.trim()}`;
            await Matrix.sendMessage(m.from, { text: formattedReply }, { quoted: m });
            await m.React("✅");
        } else {
            await m.React("❌");
            await Matrix.sendMessage(m.from, { text: "⚠️ Impossible de générer une réponse pour le moment." }, { quoted: m });
        }

    } catch (err) {
        console.error("Erreur commande gpt/ai:", err);
        await m.React("❌");
        await Matrix.sendMessage(m.from, { text: `⚠️ Erreur : ${err.message || err}` }, { quoted: m });
    }
};

export default gpt;
