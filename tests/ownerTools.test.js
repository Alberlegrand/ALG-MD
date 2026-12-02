import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import config from '../config.cjs';
import supabaseManager from '../src/assistant/supabaseClient.js';
import { isOwnerPluginEnabled } from '../src/assistant/ownerTools.js';
import { setupWebDashboard } from '../src/assistant/webDashboard.js';

test('owner tools dashboard authenticates and persists tool switches', async t => {
    const originalPassword = config.DASHBOARD_PASSWORD;
    const originalAutoRead = config.AUTO_READ;
    const originalIsConfigured = supabaseManager.isConfigured;
    const originalGetSettings = supabaseManager.getOwnerToolSettings;
    const originalSetSetting = supabaseManager.setOwnerToolSetting;
    const writes = [];

    config.DASHBOARD_PASSWORD = 'test-dashboard-password';
    supabaseManager.isConfigured = () => true;
    supabaseManager.getOwnerToolSettings = async () => [
        { tool_id: 'command_add_status', enabled: false },
        { tool_id: 'auto_read', enabled: true }
    ];
    supabaseManager.setOwnerToolSetting = async (...values) => {
        writes.push(values);
        return true;
    };
    let destroyedSessions = 0;

    t.after(() => {
        config.DASHBOARD_PASSWORD = originalPassword;
        config.AUTO_READ = originalAutoRead;
        supabaseManager.isConfigured = originalIsConfigured;
        supabaseManager.getOwnerToolSettings = originalGetSettings;
        supabaseManager.setOwnerToolSetting = originalSetSetting;
    });

    const app = express();
    app.use(express.json());
    setupWebDashboard(app, {
        getMatrix: () => null,
        getState: () => ({ status: 'disconnected' }),
        destroySession: async () => {
            destroyedSessions += 1;
            return { remoteErrors: ['Sauvegarde distante inaccessible'] };
        }
    });

    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
        server.once('listening', resolve);
        server.once('error', reject);
    });
    t.after(() => new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
    }));

    const address = server.address();
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const authorization = `Basic ${Buffer.from('owner:test-dashboard-password').toString('base64')}`;

    const unauthenticatedPage = await fetch(`${baseUrl}/`);
    assert.equal(unauthenticatedPage.status, 401);
    const unauthenticatedApi = await fetch(`${baseUrl}/api/owner-tools`);
    assert.equal(unauthenticatedApi.status, 401);
    const unauthenticatedSessionDelete = await fetch(`${baseUrl}/api/session`, { method: 'DELETE' });
    assert.equal(unauthenticatedSessionDelete.status, 401);

    const page = await fetch(`${baseUrl}/owner-tools`, {
        headers: { Authorization: authorization }
    });
    assert.equal(page.status, 200);
    assert.match(await page.text(), /id="owner-tools"/);

    const whatsappPage = await fetch(`${baseUrl}/whatsapp`, { headers: { Authorization: authorization } });
    assert.equal(whatsappPage.status, 200);
    assert.match(await whatsappPage.text(), /Supprimer la session/);
    const sessionDelete = await fetch(`${baseUrl}/api/session`, {
        method: 'DELETE',
        headers: { Authorization: authorization }
    });
    assert.equal(sessionDelete.status, 200);
    const deletionResult = await sessionDelete.json();
    assert.equal(deletionResult.success, true);
    assert.match(deletionResult.message, /sauvegardes distantes/);
    assert.deepEqual(deletionResult.warnings, ['Sauvegarde distante inaccessible']);
    assert.equal(destroyedSessions, 1);

    const commandsPage = await fetch(`${baseUrl}/commands`, { headers: { Authorization: authorization } });
    assert.equal(commandsPage.status, 200);
    assert.match(await commandsPage.text(), /id="whatsapp-menu-categories"/);
    const commandsResponse = await fetch(`${baseUrl}/api/commands`, { headers: { Authorization: authorization } });
    assert.equal(commandsResponse.status, 200);
    const commandInventory = await commandsResponse.json();
    assert.ok(commandInventory.categories.some(category => category.id === 'help_view_all'));
    const pingCommand = commandInventory.commands.find(command => command.pluginFile === 'ping.js');
    assert.ok(pingCommand);
    assert.equal(pingCommand.enabled, true);

    const settingsPage = await fetch(`${baseUrl}/settings`, { headers: { Authorization: authorization } });
    assert.equal(settingsPage.status, 200);
    assert.match(await settingsPage.text(), /id="secret-status-list"/);
    const settingsResponse = await fetch(`${baseUrl}/api/settings`, { headers: { Authorization: authorization } });
    assert.equal(settingsResponse.status, 200);
    const settings = await settingsResponse.json();
    assert.ok(settings.settings.some(setting => setting.key === 'MODE'));
    assert.ok(settings.secrets.every(secret => typeof secret.configured === 'boolean' && !('value' in secret)));
    for (const secretKey of ['SESSION_ID', 'GEMINI_KEY', 'OPENROUTER_KEY', 'SUPABASE_KEY', 'DASHBOARD_PASSWORD']) {
        const secret = config[secretKey];
        if (typeof secret === 'string' && secret) assert.equal(JSON.stringify(settings).includes(secret), false);
    }

    const secretEdit = await fetch(`${baseUrl}/api/settings/GEMINI_KEY`, {
        method: 'PUT',
        headers: { Authorization: authorization, 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: 'should-not-be-accepted' })
    });
    assert.equal(secretEdit.status, 400);

    const listing = await fetch(`${baseUrl}/api/owner-tools`, {
        headers: { Authorization: authorization }
    });
    assert.equal(listing.status, 200);
    const { tools } = await listing.json();
    assert.equal(tools.find(tool => tool.id === 'command_add_status').enabled, false);
    assert.equal(isOwnerPluginEnabled('addstatus.js'), false);
    assert.equal(config.AUTO_READ, true);

    const automationUpdate = await fetch(`${baseUrl}/api/owner-tools/auto_read`, {
        method: 'PUT',
        headers: { Authorization: authorization, 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: false })
    });
    assert.equal(automationUpdate.status, 200);
    assert.equal(config.AUTO_READ, false);

    const update = await fetch(`${baseUrl}/api/owner-tools/command_add_status`, {
        method: 'PUT',
        headers: { Authorization: authorization, 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true })
    });
    assert.equal(update.status, 200);
    assert.equal(isOwnerPluginEnabled('addstatus.js'), true);
    assert.equal(writes.length, 2);
    assert.equal(writes[0][1], 'auto_read');
    assert.equal(writes[0][2], false);
    assert.equal(writes[1][1], 'command_add_status');
    assert.equal(writes[1][2], true);

    const disablePing = await fetch(`${baseUrl}/api/owner-tools/${encodeURIComponent(pingCommand.id)}`, {
        method: 'PUT',
        headers: { Authorization: authorization, 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: false })
    });
    assert.equal(disablePing.status, 200);
    assert.equal(isOwnerPluginEnabled('ping.js'), false);
    await fetch(`${baseUrl}/api/owner-tools/${encodeURIComponent(pingCommand.id)}`, {
        method: 'PUT',
        headers: { Authorization: authorization, 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true })
    });
    assert.equal(isOwnerPluginEnabled('ping.js'), true);

    config.DASHBOARD_PASSWORD = '';
    const missingPassword = await fetch(`${baseUrl}/`);
    assert.equal(missingPassword.status, 503);
});
