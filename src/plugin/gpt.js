import config from '../../config.cjs';
import openrouter from '../assistant/openrouter.js';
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
            text: `💡 *Utilisation de la commande :*\n\`${prefix}${cmd} <votre question ou prompt>\`\n\n*Exemple :* \`${prefix}${cmd} Explique-moi le fonctionnement des API en JavaScript\``
        }, { quoted: m });
        return;
    }

    try {
        await m.React("🧠");

        let responseText = "";
        let usedModel = "";

        // 1. Si OpenRouter est configuré
        if (openrouter.isConfigured()) {
            let modelToUse = null;
            if (cmd === 'deepseek') modelToUse = 'deepseek/deepseek-chat';
            else if (cmd === 'claude') modelToUse = 'anthropic/claude-3.5-sonnet';
            else if (cmd === 'gpt' || cmd === 'chatgpt') modelToUse = 'openai/gpt-4o';

            try {
                const res = await openrouter.chat({
                    messages: [{ role: 'user', content: prompt }],
                    systemPrompt: "Tu es une IA conversationnelle experte et bienveillante intégrée au bot WhatsApp ALG-MD.",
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
                const model = genAI.getGenerativeModel({ model: config.AI_MODEL || "gemini-3.5-flash" });
                const res = await model.generateContent(prompt);
                responseText = res.response.text();
                usedModel = config.AI_MODEL || "gemini-3.5-flash";
            }
        }

        if (responseText) {
            const formattedReply = `🤖 *${config.AI_ASSISTANT_NAME || "ALG-MD AI"}* (${usedModel})\n\n${responseText.trim()}`;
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
