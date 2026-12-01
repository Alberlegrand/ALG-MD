import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import config from '../config.cjs';
import { setupWebDashboard } from '../src/assistant/webDashboard.js';

test('AI assistant dashboard exposes feature state and validates test requests', async t => {
    const originalPassword = config.DASHBOARD_PASSWORD;
    config.DASHBOARD_PASSWORD = 'test-dashboard-password';
    t.after(() => {
        config.DASHBOARD_PASSWORD = originalPassword;
    });

    const app = express();
    app.use(express.json());
    setupWebDashboard(app, { getState: () => ({ status: 'disconnected' }) });

    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
        server.once('listening', resolve);
        server.once('error', reject);
    });
    t.after(() => new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
    }));

    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const authorization = `Basic ${Buffer.from('owner:test-dashboard-password').toString('base64')}`;
    const headers = { Authorization: authorization };

    const overviewPage = await fetch(`${baseUrl}/`, { headers });
    assert.equal(overviewPage.status, 200);
    const overviewHtml = await overviewPage.text();
    assert.match(overviewHtml, /data-connected="false"/);
    assert.match(overviewHtml, /class="sidebar"/);
    assert.match(overviewHtml, /href="\/ai"/);
    assert.match(overviewHtml, /class="active" href="\/"/);
    assert.doesNotMatch(overviewHtml, /id="ai-assistant"/);

    const whatsappPage = await fetch(`${baseUrl}/whatsapp`, { headers });
    assert.equal(whatsappPage.status, 200);
    assert.match(await whatsappPage.text(), /id="pairing"/);
    const actionsPage = await fetch(`${baseUrl}/actions`, { headers });
    assert.equal(actionsPage.status, 200);
    assert.match(await actionsPage.text(), /id="tools"/);

    const aiPage = await fetch(`${baseUrl}/ai`, { headers });
    assert.equal(aiPage.status, 200);
    const aiHtml = await aiPage.text();
    assert.match(aiHtml, /id="ai-assistant"/);
    assert.match(aiHtml, /class="active" href="\/ai"/);
    assert.doesNotMatch(aiHtml, /id="owner-tools"/);

    const clientScript = await fetch(`${baseUrl}/dashboard.js`, { headers });
    assert.equal(clientScript.status, 200);
    assert.match(clientScript.headers.get('content-type'), /javascript/);

    const pairingRedirect = await fetch(`${baseUrl}/pairing`, { headers, redirect: 'manual' });
    assert.equal(pairingRedirect.status, 302);
    assert.equal(pairingRedirect.headers.get('location'), '/whatsapp');

    const status = await fetch(`${baseUrl}/api/ai/status`, { headers });
    assert.equal(status.status, 200);
    const state = await status.json();
    assert.equal(state.features.length, 4);
    assert.ok(state.features.some(feature => feature.id === 'assistant'));
    assert.ok(state.tools.length > 0);
    assert.equal(JSON.stringify(state).includes('GEMINI_KEY'), false);

    const invalidFeature = await fetch(`${baseUrl}/api/ai/features/not-a-feature`, {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true })
    });
    assert.equal(invalidFeature.status, 400);

    const invalidTest = await fetch(`${baseUrl}/api/ai/test`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'gemini', prompt: '' })
    });
    assert.equal(invalidTest.status, 400);
    assert.match((await invalidTest.json()).error, /message de test/i);
});
