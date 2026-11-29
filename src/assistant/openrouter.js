import axios from 'axios';
import config from '../../config.cjs';

class OpenRouterClient {
    constructor() {
        this.apiUrl = "https://openrouter.ai/api/v1/chat/completions";
    }

    getKey() {
        return (config.OPENROUTER_KEY || process.env.OPENROUTER_KEY || "").trim();
    }

    isConfigured() {
        return Boolean(this.getKey());
    }

    getDefaultModel() {
        return config.OPENROUTER_MODEL || process.env.OPENROUTER_MODEL || "deepseek/deepseek-chat";
    }

    /**
     * Envoie une requête de génération de texte à OpenRouter
     */
    async chat({ messages = [], systemPrompt = "", model = null, temperature = 0.7, maxTokens = 1500 }) {
        const apiKey = this.getKey();
        if (!apiKey) {
            throw new Error("Clé OPENROUTER_KEY non configurée dans .env");
        }

        const selectedModel = model || this.getDefaultModel();
        const formattedMessages = [];

        if (systemPrompt) {
            formattedMessages.push({ role: "system", content: systemPrompt });
        }

        for (const msg of messages) {
            formattedMessages.push({
                role: msg.role === 'assistant' ? 'assistant' : 'user',
                content: msg.content || msg.text || ""
            });
        }

        const payload = {
            model: selectedModel,
            messages: formattedMessages,
            temperature,
            max_tokens: maxTokens
        };

        const response = await axios.post(this.apiUrl, payload, {
            headers: {
                "Authorization": `Bearer ${apiKey}`,
                "HTTP-Referer": "https://github.com/ALG-MD",
                "X-Title": "ALG-MD Assistant",
                "Content-Type": "application/json"
            },
            timeout: 30000
        });

        const reply = response.data?.choices?.[0]?.message?.content;
        if (!reply) {
            throw new Error("Réponse vide d'OpenRouter");
        }

        return {
            content: reply.trim(),
            model: response.data?.model || selectedModel,
            usage: response.data?.usage
        };
    }
}

export const openrouter = new OpenRouterClient();
export default openrouter;
