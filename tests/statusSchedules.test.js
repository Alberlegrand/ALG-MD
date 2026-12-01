import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import config from '../config.cjs';
import { parseStatusScheduleMultipart, setupWebDashboard } from '../src/assistant/webDashboard.js';

function createMultipart(boundary, parts) {
    const chunks = [];
    for (const part of parts) {
        chunks.push(Buffer.from(`--${boundary}\r\n${part.headers}\r\n\r\n`));
        chunks.push(Buffer.isBuffer(part.body) ? part.body : Buffer.from(part.body));
        chunks.push(Buffer.from('\r\n'));
    }
    chunks.push(Buffer.from(`--${boundary}--\r\n`));
    return Buffer.concat(chunks);
}

test('status schedule form parser reads text and binary media safely', () => {
    const boundary = 'alg-md-status-form';
    const imageBytes = Buffer.from([0, 1, 2, 255, 13, 10]);
    const body = createMultipart(boundary, [
        { headers: 'Content-Disposition: form-data; name="time"', body: '08:30' },
        { headers: 'Content-Disposition: form-data; name="type"', body: 'image' },
        { headers: 'Content-Disposition: form-data; name="content"', body: 'Bonjour !' },
        {
            headers: 'Content-Disposition: form-data; name="file"; filename="image.png"\r\nContent-Type: image/png',
            body: imageBytes
        }
    ]);

    const parsed = parseStatusScheduleMultipart(`multipart/form-data; boundary=${boundary}`, body);
    assert.equal(parsed.time, '08:30');
    assert.equal(parsed.type, 'image');
    assert.equal(parsed.content, 'Bonjour !');
    assert.equal(parsed.file.mime, 'image/png');
    assert.deepEqual(parsed.file.buffer, imageBytes);
});

test('status schedule form parser rejects malformed, repeated, and oversized text fields', () => {
    assert.throws(
        () => parseStatusScheduleMultipart('multipart/form-data; boundary=bad', Buffer.from('not-a-form')),
        /mal formé/
    );

    const boundary = 'alg-md-status-form';
    const repeated = createMultipart(boundary, [
        { headers: 'Content-Disposition: form-data; name="time"', body: '08:30' },
        { headers: 'Content-Disposition: form-data; name="time"', body: '09:30' },
        { headers: 'Content-Disposition: form-data; name="type"', body: 'text' }
    ]);
    assert.throws(
        () => parseStatusScheduleMultipart(`multipart/form-data; boundary=${boundary}`, repeated),
        /inconnu ou répété/
    );

    const longText = createMultipart(boundary, [
        { headers: 'Content-Disposition: form-data; name="time"', body: '08:30' },
        { headers: 'Content-Disposition: form-data; name="type"', body: 'text' },
        { headers: 'Content-Disposition: form-data; name="content"', body: 'a'.repeat(501) }
    ]);
    assert.throws(
        () => parseStatusScheduleMultipart(`multipart/form-data; boundary=${boundary}`, longText),
        /500 caractères/
    );
});

test('status schedule page is authenticated and rejects malformed uploads', async t => {
    const originalPassword = config.DASHBOARD_PASSWORD;
    config.DASHBOARD_PASSWORD = 'status-dashboard-test';
    t.after(() => {
        config.DASHBOARD_PASSWORD = originalPassword;
    });

    const app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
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
    const authorization = `Basic ${Buffer.from('owner:status-dashboard-test').toString('base64')}`;
    assert.equal((await fetch(`${baseUrl}/statuses`)).status, 401);

    const page = await fetch(`${baseUrl}/statuses`, { headers: { Authorization: authorization } });
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /id="status-schedule-form"/);
    assert.match(html, /class="active" href="\/statuses"/);

    const malformedUpload = await fetch(`${baseUrl}/api/status-schedules`, {
        method: 'POST',
        headers: {
            Authorization: authorization,
            'Content-Type': 'multipart/form-data; boundary=alg-md-status-form'
        },
        body: 'invalid'
    });
    assert.equal(malformedUpload.status, 400);
});
