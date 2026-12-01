import config from '../../config.cjs';
import fs from 'node:fs';
import supabaseManager from './supabaseClient.js';
import { getStatusPublisherState, setStatusPublishingEnabled } from './statusPublisher.js';

const ownerTools = [
    { id: 'reject_calls', group: 'Automatismes', name: 'Anti-appels', description: 'Rejeter automatiquement les appels entrants.', configKey: 'REJECT_CALL' },
    { id: 'auto_read', group: 'Automatismes', name: 'Lecture automatique', description: 'Marquer automatiquement les messages comme lus.', configKey: 'AUTO_READ' },
    { id: 'auto_react', group: 'Automatismes', name: 'Réactions automatiques', description: 'Réagir automatiquement aux messages reçus.', configKey: 'AUTO_REACT' },
    { id: 'auto_typing', group: 'Automatismes', name: 'Indicateur de saisie', description: 'Afficher « en train d’écrire » avant les réponses.', configKey: 'AUTO_TYPING' },
    { id: 'auto_recording', group: 'Automatismes', name: 'Indicateur d’enregistrement', description: 'Afficher « enregistrement audio » avant les réponses.', configKey: 'AUTO_RECORDING' },
    { id: 'always_online', group: 'Automatismes', name: 'Toujours en ligne', description: 'Garder le statut WhatsApp du bot en ligne.', configKey: 'ALWAYS_ONLINE' },
    { id: 'auto_block', group: 'Automatismes', name: 'Blocage automatique', description: 'Activer la règle de blocage automatique existante.', configKey: 'AUTO_BLOCK' },
    { id: 'auto_status_seen', group: 'Automatismes', name: 'Vues de statuts', description: 'Marquer automatiquement les statuts comme vus.', configKey: 'AUTO_STATUS_SEEN' },
    { id: 'welcome_messages', group: 'Automatismes', name: 'Messages de bienvenue', description: 'Envoyer un message lors de l’arrivée ou du départ d’un membre.', configKey: 'WELCOME' },
    { id: 'morning_briefing', group: 'Automatismes', name: 'Résumé quotidien', description: 'Activer le résumé quotidien; un redémarrage est nécessaire.', configKey: 'MORNING_BRIEFING' },
    { id: 'scheduled_statuses', group: 'Automatismes', name: 'Publications de statuts programmées', description: 'Activer les publications planifiées avec .statusauto.', statusPublisher: true },
    { id: 'command_join', group: 'Commandes propriétaire', name: 'Rejoindre un groupe (.join)', description: 'Autoriser la commande propriétaire .join.', pluginFile: 'join.js' },
    { id: 'command_leave', group: 'Commandes propriétaire', name: 'Quitter un groupe (.leave)', description: 'Autoriser la commande propriétaire .leave.', pluginFile: 'exit.js' },
    { id: 'command_block', group: 'Commandes propriétaire', name: 'Bloquer un contact (.block)', description: 'Autoriser la commande propriétaire .block.', pluginFile: 'block.js' },
    { id: 'command_unblock', group: 'Commandes propriétaire', name: 'Débloquer un contact (.unblock)', description: 'Autoriser la commande propriétaire .unblock.', pluginFile: 'unblock.js' },
    { id: 'command_profile_picture', group: 'Commandes propriétaire', name: 'Photo du profil bot (.setppbot)', description: 'Autoriser la modification de la photo de profil du bot.', pluginFile: 'fullpp.js' },
    { id: 'command_status_message', group: 'Commandes propriétaire', name: 'Réponse de statut (.setstatusmsg)', description: 'Autoriser la configuration du message de réponse aux statuts.', pluginFile: 'statusmsg.js' },
    { id: 'command_status_auto', group: 'Commandes propriétaire', name: 'Gestion des statuts (.statusauto)', description: 'Autoriser la gestion des publications programmées.', pluginFile: 'statusauto.js' },
    { id: 'command_add_status', group: 'Commandes propriétaire', name: 'Publier un statut (.addstatus)', description: 'Autoriser la publication immédiate d’un statut.', pluginFile: 'addstatus.js' }
];

const restrictedPluginFiles = new Set(ownerTools.filter(tool => tool.group === 'Commandes propriétaire').map(tool => tool.pluginFile));
const knownPluginFiles = new Set(ownerTools.filter(tool => tool.pluginFile).map(tool => tool.pluginFile));

function classifyPlugin(file) {
    const name = file.toLowerCase();
    if (/download|tiktok|fbdown|gdrive|pinterest|media|tomp3/.test(name)) return 'Téléchargements';
    if (/group|promote|demote|tagall|hidetag|setdesc|setgroup|invite|linkgc|welcome/.test(name)) return 'Groupes';
    if (/gemini|gpt|ai|assistant/.test(name)) return 'Intelligence artificielle';
    if (/search|play|lyrics|whatmusic|crick|sport|imdb/.test(name)) return 'Recherche';
    if (/stalk|github|waifu|flirt/.test(name)) return 'Profils';
    if (/binary|sticker|emojimix|effect|qc|take|romovebg|readqr|qrgenerater/.test(name)) return 'Convertisseur et médias';
    if (/join|exit|block|unblock|fullpp|status|restart|mode|prefix|owner|rent/.test(name)) return 'Propriétaire';
    return 'Outils et autres';
}

function humanizePlugin(file) {
    return file.replace(/\.js$/i, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ')
        .replace(/\b\w/g, character => character.toUpperCase());
}

for (const file of fs.readdirSync(new URL('../plugin/', import.meta.url)).filter(name => name.endsWith('.js'))) {
    if (knownPluginFiles.has(file)) continue;
    const id = `plugin_${file.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    ownerTools.push({
        id,
        group: `Commandes · ${classifyPlugin(file)}`,
        name: `${humanizePlugin(file)} (.${file.replace(/\.js$/i, '')})`,
        description: `Activer ou désactiver le plugin ${file}.`,
        pluginFile: file
    });
    knownPluginFiles.add(file);
}

const toolsById = new Map(ownerTools.map(tool => [tool.id, tool]));
const pluginTools = new Map(ownerTools.filter(tool => tool.pluginFile).map(tool => [tool.pluginFile, tool]));
let enabledValues = new Map();
let settingsLoaded = false;
let settingsLoading = null;

function getInstanceId() {
    const ownerNumber = (config.OWNER_NUMBER || '').replace(/\D/g, '');
    if (!ownerNumber) throw new Error('OWNER_NUMBER doit être configuré pour isoler les réglages du bot.');
    return ownerNumber;
}

function getDefaultValue(tool) {
    if (tool.configKey) return config[tool.configKey] !== false;
    if (tool.statusPublisher) return getStatusPublisherState().enabled;
    return true;
}

function applyValue(tool, enabled) {
    if (tool.configKey) config[tool.configKey] = enabled;
    if (tool.statusPublisher) setStatusPublishingEnabled(enabled);
}

function currentValue(tool) {
    return enabledValues.has(tool.id) ? enabledValues.get(tool.id) : getDefaultValue(tool);
}

export async function loadOwnerToolSettings() {
    if (settingsLoaded) return getOwnerToolList();
    if (settingsLoading) return settingsLoading;

    settingsLoading = (async () => {
        if (!supabaseManager.isConfigured()) {
            enabledValues = new Map(ownerTools.map(tool => [
                tool.id,
                restrictedPluginFiles.has(tool.pluginFile) ? false : getDefaultValue(tool)
            ]));
            settingsLoaded = true;
            return getOwnerToolList();
        }

        const rows = await supabaseManager.getOwnerToolSettings(getInstanceId());
        const persistedValues = new Map();
        for (const row of rows) {
            if (typeof row.tool_id !== 'string' || typeof row.enabled !== 'boolean') {
                throw new Error('Une ligne de owner_tool_settings contient des valeurs invalides.');
            }
            if (toolsById.has(row.tool_id) && !toolsById.get(row.tool_id).statusPublisher) {
                persistedValues.set(row.tool_id, row.enabled);
            }
        }

        const nextValues = new Map();
        for (const tool of ownerTools) {
            const enabled = persistedValues.has(tool.id)
                ? persistedValues.get(tool.id)
                : getDefaultValue(tool);
            nextValues.set(tool.id, enabled);
        }

        for (const tool of ownerTools) {
            if (persistedValues.has(tool.id)) applyValue(tool, nextValues.get(tool.id));
        }

        enabledValues = nextValues;
        settingsLoaded = true;
        return getOwnerToolList();
    })();

    try {
        return await settingsLoading;
    } finally {
        settingsLoading = null;
    }
}

export function getOwnerToolList() {
    return ownerTools.map(tool => ({
        id: tool.id,
        group: tool.group,
        name: tool.name,
        description: tool.description,
        pluginFile: tool.pluginFile || null,
        enabled: currentValue(tool)
    }));
}

export async function getOwnerToolSettings() {
    if (!settingsLoaded) await loadOwnerToolSettings();
    return getOwnerToolList();
}

export function isOwnerPluginEnabled(file) {
    const tool = pluginTools.get(file);
    if (!tool) return true;
    if (!settingsLoaded) return !restrictedPluginFiles.has(file);
    return currentValue(tool);
}

export async function setOwnerToolEnabled(toolId, enabled) {
    const tool = toolsById.get(toolId);
    if (!tool) throw new Error('Outil propriétaire inconnu.');
    if (typeof enabled !== 'boolean') throw new Error('Le réglage enabled doit être un booléen.');
    if (tool.statusPublisher) {
        enabledValues.set(tool.id, enabled);
        applyValue(tool, enabled);
        return getOwnerToolList().find(item => item.id === tool.id);
    }
    if (!supabaseManager.isConfigured()) {
        throw new Error('Supabase doit être configuré pour enregistrer les changements de commandes et d’outils.');
    }
    if (!settingsLoaded) await loadOwnerToolSettings();

    if (supabaseManager.isConfigured()) {
        await supabaseManager.setOwnerToolSetting(getInstanceId(), tool.id, enabled);
    }
    enabledValues.set(tool.id, enabled);
    applyValue(tool, enabled);
    return getOwnerToolList().find(item => item.id === tool.id);
}

export async function setOwnerToolFromCommand(toolId, enabled, successMessage) {
    try {
        await setOwnerToolEnabled(toolId, enabled);
        return successMessage;
    } catch (error) {
        console.error(`Erreur de persistance du réglage propriétaire ${toolId}:`, error.message || error);
        return `❌ Réglage non enregistré dans Supabase : ${error.message || 'erreur inconnue.'}`;
    }
}
