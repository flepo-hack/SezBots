'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

class FakeWebSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;

    constructor(url) {
        this.url = url;
        this.readyState = FakeWebSocket.OPEN;
        this.listeners = Object.create(null);
        this.sent = [];
    }

    addEventListener(type, fn) {
        (this.listeners[type] || (this.listeners[type] = [])).push(fn);
    }

    removeEventListener(type, fn) {
        const list = this.listeners[type];
        if (!list) return;
        const i = list.indexOf(fn);
        if (i !== -1) list.splice(i, 1);
    }

    emit(type, data) {
        for (const fn of this.listeners[type] || []) fn({ data, type });
    }

    send(data) {
        this.sent.push(data);
    }
}

const store = new Map();
const localStorage = {
    getItem(key) { return store.has(key) ? store.get(key) : null; },
    setItem(key, value) { store.set(key, String(value)); },
    removeItem(key) { store.delete(key); }
};
const windowObject = { __SEZ_TEST__: true, WebSocket: FakeWebSocket };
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
    WebSocket: FakeWebSocket,
    document: {
        readyState: 'complete',
        documentElement: null,
        body: null,
        addEventListener() {},
        createElement() { return { style: {}, addEventListener() {}, appendChild() {} }; }
    },
    MutationObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame() {}
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'SezBots.user.js'), 'utf8'), sandbox, { filename: 'SezBots.user.js' });

const api = sandbox.window.__sezBotsApi;
assert(api && api.hookWebSocket && api.clientTarget, 'WebSocket test API is missing');
api.hookWebSocket();

const ws = new sandbox.window.WebSocket('wss://use1-agar.io/abc/123');
assert(ws instanceof FakeWebSocket, 'wrapped WebSocket did not return the native socket');

const proto = api.Bot.prototype;
const serverVersion = '1.0.0';
const decryptionKey = 0x11223344;

function u8(bytes) {
    return Uint8Array.from(bytes);
}
function packet(parts) {
    return u8(parts);
}
function handshake(op, value) {
    const out = new Uint8Array(5);
    out[0] = op;
    new DataView(out.buffer).setUint32(1, value, true);
    return out;
}
function encrypt(plain, key) {
    return new Uint8Array(proto.xorBuffer(plain.buffer.slice(0), key));
}
function spawnPacket(name) {
    const nameBytes = new TextEncoder().encode(name);
    const out = new Uint8Array(2 + nameBytes.length);
    out[0] = 0;
    out.set(nameBytes, 1);
    out[out.length - 1] = 0;
    return out;
}
function movePacket(x, y) {
    const out = new Uint8Array(13);
    const dv = new DataView(out.buffer);
    dv.setUint8(0, 16);
    dv.setInt32(1, x, true);
    dv.setInt32(5, y, true);
    dv.setUint32(9, decryptionKey, true);
    return out;
}

const server241 = new Uint8Array(1 + 4 + serverVersion.length + 1);
server241[0] = 241;
new DataView(server241.buffer).setUint32(1, decryptionKey, true);
server241.set(new TextEncoder().encode(serverVersion), 5);
ws.emit('message', server241.buffer);

let key = proto.murmur2('use1-agar.io/abc/123' + serverVersion, 255);

ws.send(handshake(254, 42).buffer);
assert.strictEqual(api.botConfig.protocolVersion, 42, 'protocol handshake was not read');

ws.send(handshake(255, 31117).buffer);
assert.strictEqual(api.botConfig.clientVersion, 31117, 'client handshake was not read');

const incomingKey = (decryptionKey ^ 31117) >>> 0;
const ownCell = new Uint8Array(5);
ownCell[0] = 32;
new DataView(ownCell.buffer).setUint32(1, 777, true);
ws.emit('message', encrypt(ownCell, incomingKey).buffer);
assert(api.botConfig.playerCellIds.has(777), 'player cell id was not captured');

ws.send(encrypt(spawnPacket('Player'), key).buffer);
assert.strictEqual(api.botConfig.playerName, 'Player', 'player name was not captured');
key = proto.rotateKey(key);

ws.send(encrypt(u8([17]), key).buffer);
key = proto.rotateKey(key);

ws.send(encrypt(movePacket(1234, -567), key).buffer);
assert.strictEqual(api.clientTarget.x, 1234, 'move x was not captured');
assert.strictEqual(api.clientTarget.y, -567, 'move y was not captured');
assert(api.clientTarget.at > 0, 'move timestamp was not set');

console.log('ok - WebSocket handshake, spawn name, key rotation and move capture');
console.log('\n1 SezBots WebSocket check passed.');
