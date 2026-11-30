import assert from 'node:assert/strict';
import { test } from 'node:test';
import { configureConsoleLogging } from '../src/assistant/consoleLogging.js';

test('error log level hides routine console output but preserves errors', () => {
    const originalMethods = {
        trace: console.trace,
        debug: console.debug,
        log: console.log,
        info: console.info,
        warn: console.warn,
        error: console.error
    };

    try {
        configureConsoleLogging('error');
        assert.notEqual(console.log, originalMethods.log);
        assert.notEqual(console.info, originalMethods.info);
        assert.notEqual(console.warn, originalMethods.warn);
        assert.equal(console.error, originalMethods.error);
    } finally {
        Object.assign(console, originalMethods);
    }
});
