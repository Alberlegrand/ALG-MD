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
        getState: () => ({ status: 'disconnected' })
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

    const page = await fetch(`${baseUrl}/owner-tools`, {
        headers: { Authorization: authorization }
    });
    assert.equal(page.status, 200);
    assert.match(await page.text(), /id="owner-tools"/);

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

    config.DASHBOARD_PASSWORD = '';
    const missingPassword = await fetch(`${baseUrl}/`);
    assert.equal(missingPassword.status, 503);
});
