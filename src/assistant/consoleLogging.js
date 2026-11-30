const levels = {
    trace: 10,
    debug: 20,
    info: 30,
    warn: 40,
    error: 50,
    fatal: 60
};

const consoleMethods = {
    trace: 10,
    debug: 20,
    log: 30,
    info: 30,
    warn: 40
};

export function configureConsoleLogging(level) {
    const threshold = levels[level];
    if (!threshold) {
        throw new Error(`LOG_LEVEL invalide : ${level}. Valeurs acceptées : ${Object.keys(levels).join(', ')}.`);
    }

    for (const [method, priority] of Object.entries(consoleMethods)) {
        if (priority < threshold) console[method] = () => {};
    }

    return level;
}
