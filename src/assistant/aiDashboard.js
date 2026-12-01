import { GoogleGenerativeAI } from '@google/generative-ai';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../../config.cjs';
import { geminiToolDeclarations } from './tools.js';
import openrouter from './openrouter.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.resolve(__dirname, '../../.env');

const features = [
    { id: 'assistant', label: 'Assistant IA', description: 'Réponses conversationnelles et commandes IA.', configKey: 'AI_ASSISTANT_ENABLED' },
    { id: 'copilot', label: 'Copilote', description: 'Observation des conversations pour les résumés et recherches.', configKey: 'AI_COPILOT_ENABLED' },
    { id: 'passiveLearning', label: 'Apprentissage passif', description: 'Apprentissage à partir des messages reçus.', configKey: 'AI_PASSIVE_LEARNING' },
    { id: 'autoReply', label: 'Réponse automatique en privé', description: 'Répond aux messages privés des contacts autorisés.', configKey: 'AI_AUTO_REPLY_DM' }
];

const toolStats = new Map();
const recentActivity = [];
const MAX_ACTIVITY = 20;
const totals = { requests: 0, succeeded: 0, failed: 0 };
let lastRequest = null;

function addActivity(activity) {
    recentActivity.unshift({ ...activity, at: new Date().toISOString() });
    if (recentActivity.length > MAX_ACTIVITY) recentActivity.length = MAX_ACTIVITY;
}

export function getAiDashboardState() {
    return {
        enabled: config.AI_ASSISTANT_ENABLED !== false,
        name: config.AI_ASSISTANT_NAME || 'ALG Assistant',
        model: config.AI_MODEL || 'gemini-3.5-flash',
        features: features.map(feature => ({
            id: feature.id,
            label: feature.label,
            description: feature.description,
            enabled: config[feature.configKey] !== false
        })),
        providers: [
            { id: 'gemini', label: 'Google Gemini', configured: Boolean(config.GEMINI_KEY || process.env.GEMINI_KEY || process.env.GEMINI_API_KEY), model: config.AI_MODEL || 'gemini-3.5-flash' },
            { id: 'openrouter', label: 'OpenRouter', configured: openrouter.isConfigured(), model: openrouter.getDefaultModel() }
        ],
        tools: geminiToolDeclarations.map(tool => {
            const stats = toolStats.get(tool.name) || { calls: 0, failed: 0, lastUsed: null };
            return { name: tool.name, description: tool.description, calls: stats.calls, failed: stats.failed, lastUsed: stats.lastUsed };
        }),
        totals: { ...totals, lastRequest },
        activity: [...recentActivity]
    };
}

export function setAiFeatureEnabled(featureId, enabled) {
    if (typeof enabled !== 'boolean') throw new Error('Le champ enabled doit être un booléen.');
    const feature = features.find(item => item.id === featureId);
    if (!feature) throw new Error('Fonctionnalité IA inconnue.');

    let persisted = false;
    if (fs.existsSync(envPath)) {
        let envContent = fs.readFileSync(envPath, 'utf8');
        const linePattern = new RegExp(`^[ \\t]*${feature.configKey}[ \\t]*=.*$`, 'm');
        if (linePattern.test(envContent)) {
            envContent = envContent.replace(linePattern, `${feature.configKey}=${enabled}`);
        } else {
            envContent = `${feature.configKey}=${enabled}\n${envContent}`;
        }
        fs.writeFileSync(envPath, envContent, 'utf8');
        persisted = true;
    }

    config[feature.configKey] = enabled;
    process.env[feature.configKey] = String(enabled);
    return {
        feature: {
            id: feature.id,
            label: feature.label,
            enabled
        },
        persisted
    };
}

export function recordAiTool(name, success = true) {
    if (!geminiToolDeclarations.some(tool => tool.name === name)) return;
    const stats = toolStats.get(name) || { calls: 0, failed: 0, lastUsed: null };
    stats.calls += 1;
    if (!success) stats.failed += 1;
    stats.lastUsed = new Date().toISOString();
    toolStats.set(name, stats);
    addActivity({ type: 'tool', label: `Outil utilisé : ${name}`, success });
}

export function recordAiRequest({ provider, model, durationMs, success, error }) {
    totals.requests += 1;
    if (success) totals.succeeded += 1;
    else totals.failed += 1;

    lastRequest = {
        provider,
        model,
        durationMs,
        success,
        at: new Date().toISOString(),
        error: error ? 'provider_error' : null
    };
    addActivity({
        type: 'request',
        label: `${provider} · ${model}`,
        success
    });
}

export async function testAiProvider({ prompt, provider }) {
    if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('Saisissez un message de test.');
    if (prompt.length > 500) throw new Error('Le message de test ne peut pas dépasser 500 caractères.');
    if (!['gemini', 'openrouter'].includes(provider)) throw new Error('Fournisseur IA inconnu.');

    const startedAt = Date.now();
    let model = '';
    try {
        let response;
        if (provider === 'gemini') {
            const apiKey = config.GEMINI_KEY || process.env.GEMINI_KEY || process.env.GEMINI_API_KEY;
            if (!apiKey) throw new Error('La clé Gemini n’est pas configurée.');
            model = config.AI_MODEL || 'gemini-3.5-flash';
            const client = new GoogleGenerativeAI(apiKey);
            const result = await client.getGenerativeModel({ model }).generateContent(prompt);
            response = result.response.text();
        } else {
            if (!openrouter.isConfigured()) throw new Error('La clé OpenRouter n’est pas configurée.');
            model = openrouter.getDefaultModel();
            const result = await openrouter.chat({ messages: [{ role: 'user', content: prompt }] });
            response = result.content;
        }

        const durationMs = Date.now() - startedAt;
        recordAiRequest({ provider, model, durationMs, success: true });
        return { success: true, provider, model, durationMs, response };
    } catch (error) {
        recordAiRequest({ provider, model: model || 'non disponible', durationMs: Date.now() - startedAt, success: false, error: error.message || error });
        throw error;
    }
}
