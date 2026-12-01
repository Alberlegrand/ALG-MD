import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../../config.cjs';

const envPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.env');

const settings = [
    { key: 'PREFIX', category: 'Bot', label: 'Préfixe des commandes', description: 'Caractère utilisé avant les commandes.', type: 'text', maxLength: 3 },
    { key: 'MODE', category: 'Bot', label: 'Mode de fonctionnement', description: 'Le mode privé limite les commandes aux propriétaires.', type: 'select', options: ['public', 'private'], restartRequired: true },
    { key: 'LOG_LEVEL', category: 'Bot', label: 'Niveau des journaux', description: 'Niveau de détail des journaux de démarrage.', type: 'select', options: ['error', 'warn', 'info', 'debug'], restartRequired: true },
    { key: 'OWNER_NAME', category: 'Bot', label: 'Nom du propriétaire', description: 'Nom affiché dans les menus du bot.', type: 'text', maxLength: 60 },
    { key: 'ADMIN_NUMBER', category: 'Bot', label: 'Numéro administrateur', description: 'Numéro autorisé par certaines commandes de gestion.', type: 'phone' },
    { key: 'PAIRING_NUMBER', category: 'WhatsApp', label: 'Numéro de jumelage par défaut', description: 'Numéro prérempli dans le formulaire de connexion.', type: 'phone', allowEmpty: true },
    { key: 'AI_ASSISTANT_NAME', category: 'AI Assistant', label: 'Nom de l’assistant', description: 'Nom affiché dans les réponses et le dashboard.', type: 'text', maxLength: 60 },
    { key: 'AI_MODEL', category: 'AI Assistant', label: 'Modèle Gemini', description: 'Identifiant du modèle utilisé par Gemini.', type: 'model', maxLength: 100 },
    { key: 'OPENROUTER_MODEL', category: 'AI Assistant', label: 'Modèle OpenRouter', description: 'Identifiant du modèle de secours OpenRouter.', type: 'model', maxLength: 120 },
    { key: 'AI_AUTO_REPLY_BLACKLIST', category: 'AI Assistant', label: 'Liste de blocage IA', description: 'Numéros (ou fragments) séparés par des virgules, ignorés par la réponse automatique.', type: 'list', maxLength: 500 },
    { key: 'AI_AUTO_REPLY_WHITELIST', category: 'AI Assistant', label: 'Liste d’autorisation IA', description: 'Numéros autorisés pour la réponse automatique, séparés par des virgules.', type: 'list', maxLength: 500 },
    { key: 'BRIEFING_TIME', category: 'Automatismes', label: 'Horaire du résumé quotidien', description: 'Expression cron à cinq champs; un redémarrage est nécessaire.', type: 'cron', restartRequired: true }
];

const readOnlySettings = [
    { key: 'PORT', category: 'Informations protégées', label: 'Port du serveur web', description: 'Le port est choisi au démarrage du processus.', readOnly: true, restartRequired: true },
    { key: 'OWNER_NUMBER', category: 'Informations protégées', label: 'Numéro du propriétaire', description: 'Masqué pour éviter d’exposer le numéro complet.', readOnly: true },
    { key: 'AUTO_STATUS_LIKE', category: 'Paramètres historiques non appliqués', label: 'Réactions automatiques aux statuts', description: 'Cette valeur existe dans la configuration, mais aucun traitement correspondant n’est présent dans le code actuel.', readOnly: true },
    { key: 'AUTO_STATUS_REPLY', category: 'Paramètres historiques non appliqués', label: 'Réponses automatiques aux statuts', description: 'La commande de réglage existe, mais aucun traitement de réponse correspondant n’est présent dans le code actuel.', readOnly: true },
    { key: 'STATUS_READ_MSG', category: 'Paramètres historiques non appliqués', label: 'Message de réponse aux statuts', description: 'La commande de réglage existe, mais ce texte n’est pas utilisé par le code actuel.', readOnly: true },
    { key: 'AUTO_DL', category: 'Paramètres historiques non appliqués', label: 'Téléchargement automatique', description: 'Aucun traitement correspondant à cette option n’est présent dans le code actuel.', readOnly: true },
    { key: 'ANTI_DELETE', category: 'Paramètres historiques non appliqués', label: 'Anti-suppression', description: 'Aucun traitement correspondant à cette option n’est présent dans le code actuel.', readOnly: true },
    { key: 'NOT_ALLOW', category: 'Paramètres historiques non appliqués', label: 'Restriction des commandes', description: 'Aucun traitement correspondant à cette option n’est présent dans le code actuel.', readOnly: true }
];

const secretSettings = [
    { key: 'SESSION_ID', label: 'Session WhatsApp' },
    { key: 'GEMINI_KEY', label: 'Clé Google Gemini', aliases: ['GEMINI_API_KEY'] },
    { key: 'OPENROUTER_KEY', label: 'Clé OpenRouter' },
    { key: 'SUPABASE_URL', label: 'URL du service Supabase' },
    { key: 'SUPABASE_KEY', label: 'Clé serveur Supabase', aliases: ['SUPABASE_SECRET_KEY', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_ANON_KEY'] },
    { key: 'DASHBOARD_PASSWORD', label: 'Mot de passe du dashboard' },
    { key: 'ELEVENLAB_API_KEY', label: 'Clé ElevenLabs' }
];

function invalidSetting(message) {
    const error = new Error(message);
    error.statusCode = 400;
    return error;
}

function getSettingValue(key) {
    const value = config[key];
    return value === undefined || value === null ? '' : String(value);
}

function isSecretConfigured(setting) {
    return [setting.key, ...(setting.aliases || [])].some(key =>
        Boolean(String(config[key] || process.env[key] || '').trim())
    );
}

export function getDashboardSettings() {
    return {
        settings: [
            ...settings.map(setting => ({
                ...setting,
                value: getSettingValue(setting.key),
                restartRequired: Boolean(setting.restartRequired)
            })),
            ...readOnlySettings.map(setting => ({
                ...setting,
                value: setting.key === 'OWNER_NUMBER'
                    ? (String(config.OWNER_NUMBER || '').replace(/\D/g, '').slice(-4).padStart(4, '•') || 'Non configuré')
                    : setting.key === 'PORT'
                        ? process.env.PORT || '3000'
                        : getSettingValue(setting.key)
            }))
        ],
        secrets: secretSettings.map(setting => ({
            key: setting.key,
            label: setting.label,
            configured: isSecretConfigured(setting)
        }))
    };
}

function validateSetting(setting, value) {
    if (typeof value !== 'string') throw invalidSetting('La valeur doit être du texte.');
    if (value.length > (setting.maxLength || 200)) throw invalidSetting('La valeur dépasse la longueur autorisée.');
    if (/[\r\n\0]/.test(value)) throw invalidSetting('Les retours à la ligne ne sont pas autorisés.');
    if (!value && setting.allowEmpty) return value;
    if (setting.type === 'select' && !setting.options.includes(value)) throw invalidSetting('Option de configuration invalide.');
    if (setting.type === 'phone' && !/^\d{8,15}$/.test(value)) throw invalidSetting('Saisissez un numéro international de 8 à 15 chiffres.');
    if (setting.type === 'model' && !/^[A-Za-z0-9._:/-]+$/.test(value)) throw invalidSetting('Identifiant de modèle invalide.');
    if (setting.type === 'list' && value && !/^[\d+,\s-]+$/.test(value)) throw invalidSetting('Utilisez uniquement des numéros séparés par des virgules.');
    if (setting.type === 'cron' && !/^[\d*/,-]+(?:\s+[\d*/,-]+){4}$/.test(value)) throw invalidSetting('L’horaire doit être une expression cron valide à cinq champs.');
    if (setting.key === 'PREFIX' && !/^[.!#\/\\]{1,3}$/.test(value)) throw invalidSetting('Le préfixe doit contenir 1 à 3 caractères parmi . ! # / et \\.');
    return value;
}

function writeEnvValue(key, value) {
    if (!fs.existsSync(envPath)) return false;
    let content = fs.readFileSync(envPath, 'utf8');
    const escaped = `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
    const line = `${key}=${escaped}`;
    const pattern = new RegExp(`^[ \\t]*${key}[ \\t]*=.*$`, 'm');
    content = pattern.test(content)
        ? content.replace(pattern, line)
        : `${line}\n${content}`;
    fs.writeFileSync(envPath, content, 'utf8');
    return true;
}

export function updateDashboardSetting(key, value) {
    const setting = settings.find(item => item.key === key && !item.readOnly);
    if (!setting) throw invalidSetting('Paramètre inconnu ou non modifiable.');
    const validatedValue = validateSetting(setting, value);
    const persisted = writeEnvValue(key, validatedValue);

    config[key] = validatedValue;
    process.env[key] = validatedValue;

    return {
        setting: {
            key,
            label: setting.label,
            value: validatedValue,
            restartRequired: Boolean(setting.restartRequired)
        },
        persisted
    };
}
