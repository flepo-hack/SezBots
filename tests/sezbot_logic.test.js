'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'SezBots.user.js'), 'utf8');
const store = new Map();
const localStorage = {
    getItem(key) { return store.has(key) ? store.get(key) : null; },
    setItem(key, value) { store.set(key, String(value)); },
    removeItem(key) { store.delete(key); }
};
const windowObject = { __SEZ_TEST__: true };
const sandbox = {
    window: windowObject,
    localStorage,
    location: { hostname: 'agar.io', href: 'https://agar.io/', pathname: '/' },
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    TextDecoder,
    TextEncoder,
    WebSocket: class WebSocketStub {
        static CONNECTING = 0;
        static OPEN = 1;
    },
    document: {
        readyState: 'complete',
        documentElement: null,
        body: null,
        addEventListener() {},
        createElement() { return { style: {}, addEventListener() {}, appendChild() {} }; }
    },
    MutationObserver: class MutationObserverStub {
        observe() {}
        disconnect() {}
    },
    requestAnimationFrame() {}
};
vm.createContext(sandbox);
vm.runInContext(source, sandbox, { filename: 'SezBots.user.js' });

const api = sandbox.window.__sezBotsApi;
assert(api && api.Bot && api.Entity, 'SezBots API was not exposed');

function makeConfig(overrides) {
    return Object.assign({
        testMode: true,
        botAi: false,
        vShield: false,
        emgMode: false,
        playerName: 'Player',
        playerCellIds: new Set(),
        cords: { x: 0, y: 0 },
        cordsAbsolute: false,
        botCount: 1,
        agarServer: null,
        clientVersion: 31116,
        protocolVersion: 23,
        stoppedBots: true,
        startedBots: false
    }, overrides || {});
}

function addEntity(bot, props) {
    const entity = new api.Entity();
    Object.assign(entity, props);
    bot.cells.set(entity.id, entity);
    if (entity.isPellet) bot.pellets.set(entity.id, entity);
    return entity;
}

function makeBot(overrides) {
    const bot = new api.Bot(makeConfig(overrides));
    bot.isAlive = true;
    bot.myCellIDs = [1];
    bot.ownSet = new Set([1]);
    bot.cells.clear();
    bot.pellets.clear();
    bot.pelletCache = null;
    bot.lastTarget = null;
    bot.moveTo = (x, y) => { bot.lastTarget = { x, y }; };
    addEntity(bot, { id: 1, x: 0, y: 0, size: 40, name: 'SezBots' });
    return bot;
}

let passed = 0;
function test(name, fn) {
    try {
        fn();
        passed++;
        console.log(`ok ${passed} - ${name}`);
    } catch (err) {
        console.error(`not ok - ${name}`);
        throw err;
    }
}

test('EMG rushes straight to the player cell', () => {
    const bot = makeBot({ emgMode: true, playerName: 'Player' });
    addEntity(bot, { id: 2, x: 1000, y: 0, size: 100, name: 'Player' });
    bot.move();
    assert(bot.lastTarget, 'expected a move target');
    assert(bot.lastTarget.x > 300, `expected forward movement, got x=${bot.lastTarget.x}`);
    assert(Math.abs(bot.lastTarget.y) < 1, `expected no sidestep, got y=${bot.lastTarget.y}`);
});

test('EMG ignores food next to the bot', () => {
    const bot = makeBot({ emgMode: true, playerName: 'Player' });
    addEntity(bot, { id: 2, x: 1000, y: 0, size: 100, name: 'Player' });
    addEntity(bot, { id: 3, x: 50, y: 0, size: 10, isPellet: true, name: '' });
    bot.move();
    assert(bot.lastTarget.x > 300, `EMG should not detour for food, got x=${bot.lastTarget.x}`);
});

test('EMG sidesteps a bigger player ahead and keeps moving forward', () => {
    const bot = makeBot({ emgMode: true, playerName: 'Player' });
    addEntity(bot, { id: 2, x: 1000, y: 0, size: 100, name: 'Player' });
    addEntity(bot, { id: 3, x: 150, y: 0, size: 80, name: 'Enemy' });
    bot.move();
    assert(Math.abs(bot.lastTarget.y) > 50, `expected a sidestep, got y=${bot.lastTarget.y}`);
    assert(bot.lastTarget.x > 0, `expected forward progress, got x=${bot.lastTarget.x}`);
});

test('EMG avoids a virus when the bot can pop on it', () => {
    const bot = makeBot({ emgMode: true, playerName: 'Player' });
    bot.myCellIDs = [1];
    bot.ownSet = new Set([1]);
    bot.cells.set(1, Object.assign(new api.Entity(), { id: 1, x: 0, y: 0, size: 140, name: 'SezBots' }));
    addEntity(bot, { id: 2, x: 1000, y: 0, size: 100, name: 'Player' });
    addEntity(bot, { id: 3, x: 150, y: 0, size: 100, isVirus: true, name: '' });
    bot.move();
    assert(Math.abs(bot.lastTarget.y) > 50, `expected virus avoidance, got y=${bot.lastTarget.y}`);
});

test('EMG holds a bigger bot back so it cannot eat the player', () => {
    const bot = makeBot({ emgMode: true, playerName: 'Player' });
    bot.cells.set(1, Object.assign(new api.Entity(), { id: 1, x: 0, y: 0, size: 200, name: 'SezBots' }));
    addEntity(bot, { id: 2, x: 50, y: 0, size: 100, name: 'Player' });
    bot.move();
    assert.strictEqual(bot.lastTarget.x, 0, 'bigger bot should hold its position');
    assert.strictEqual(bot.lastTarget.y, 0, 'bigger bot should hold its position');
});

test('EMG ignores a virus when the bot is too small to pop on it', () => {
    const bot = makeBot({ emgMode: true, playerName: 'Player' });
    addEntity(bot, { id: 2, x: 1000, y: 0, size: 100, name: 'Player' });
    addEntity(bot, { id: 3, x: 150, y: 0, size: 100, isVirus: true, name: '' });
    bot.move();
    assert(Math.abs(bot.lastTarget.y) < 1, `small bot should ignore the virus, got y=${bot.lastTarget.y}`);
});

test('AI mode chases a smaller player', () => {
    const bot = makeBot({ botAi: true });
    addEntity(bot, { id: 2, x: 500, y: 0, size: 20, name: 'Small' });
    bot.move();
    assert(bot.lastTarget.x > 300, `expected chase, got x=${bot.lastTarget.x}`);
});

test('AI mode grabs very close food on the way', () => {
    const bot = makeBot({ botAi: true });
    addEntity(bot, { id: 2, x: 500, y: 0, size: 20, name: 'Small' });
    addEntity(bot, { id: 3, x: 50, y: 0, size: 10, isPellet: true, name: '' });
    bot.move();
    assert.strictEqual(bot.lastTarget.x, 50);
    assert.strictEqual(bot.lastTarget.y, 0);
});

test('AI mode ignores food that is not right next to it', () => {
    const bot = makeBot({ botAi: true });
    addEntity(bot, { id: 2, x: 500, y: 0, size: 20, name: 'Small' });
    addEntity(bot, { id: 3, x: 200, y: 0, size: 10, isPellet: true, name: '' });
    bot.move();
    assert.strictEqual(bot.lastTarget.x, 500);
});

test('AI mode does not detour for food while fleeing', () => {
    const bot = makeBot({ botAi: true });
    addEntity(bot, { id: 2, x: 100, y: 0, size: 60, name: 'Big' });
    addEntity(bot, { id: 3, x: 30, y: 0, size: 10, isPellet: true, name: '' });
    bot.move();
    assert(bot.lastTarget.x < 0, `expected fleeing away from the bigger player, got x=${bot.lastTarget.x}`);
});

test('scan identifies the player by captured cell ID even when names match', () => {
    const bot = makeBot({ emgMode: true, playerName: '' });
    bot.config.playerCellIds = new Set([2]);
    addEntity(bot, { id: 2, x: 100, y: 0, size: 200, name: 'SezBots' });
    addEntity(bot, { id: 3, x: 300, y: 0, size: 100, name: 'Enemy' });
    const scan = bot.scan({ x: 0, y: 0, size: 40 }, Date.now());
    assert.strictEqual(scan.player.id, 2);
    assert.strictEqual(scan.bigger.name, 'Enemy');
});

test('scan identifies the player and keeps it out of the threat list', () => {
    const bot = makeBot({ emgMode: true, playerName: 'Player' });
    addEntity(bot, { id: 2, x: 100, y: 0, size: 200, name: 'Player' });
    addEntity(bot, { id: 3, x: 300, y: 0, size: 100, name: 'Enemy' });
    const scan = bot.scan({ x: 0, y: 0, size: 40 }, Date.now());
    assert.strictEqual(scan.player.name, 'Player');
    assert.strictEqual(scan.bigger.name, 'Enemy');
});

test('virus popping threshold matches agar.io mass rules', () => {
    const bot = makeBot({});
    assert.strictEqual(bot.canPopVirus(114), false);
    assert.strictEqual(bot.canPopVirus(115), true);
});

test('AI, VSH and EMG are mutually exclusive', () => {
    const config = api.botConfig;
    config.botAi = false;
    config.vShield = false;
    config.emgMode = false;

    api.toggleEMG();
    assert.strictEqual(config.emgMode, true);
    assert.strictEqual(config.botAi, false);
    assert.strictEqual(config.vShield, false);

    api.toggleAI();
    assert.strictEqual(config.botAi, true);
    assert.strictEqual(config.emgMode, false);

    api.toggleVShield();
    assert.strictEqual(config.vShield, true);
    assert.strictEqual(config.botAi, false);
    assert.strictEqual(config.emgMode, false);
});

console.log(`\n${passed} SezBots logic checks passed.`);
