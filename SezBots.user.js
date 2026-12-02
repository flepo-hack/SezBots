// ==UserScript==
// @name         SezBots
// @namespace    https://github.com/SezBots
// @version      6.0.0
// @description  Agar.io multi-bot AI for Android Firefox + Violentmonkey. Includes EMG rush mode.
// @author       SezBots
// @match        *://agar.io/*
// @match        *://*.agar.io/*
// @run-at       document-start
// @grant        none
// @inject-into  page
// @noframes
// ==/UserScript==

/*
 * SezBots is a mobile-first port of the ScarzBots agar.io bot.
 * It runs entirely in the page context so the WebSocket hook works on
 * Firefox for Android. The old Chrome extension bridge and the remote
 * Delta/pastebin loader were removed: they needed chrome.* APIs and
 * executed remote code, which Violentmonkey does not need.
 */
(function () {
    'use strict';

    if (window.__sezBotsLoaded) return;
    window.__sezBotsLoaded = true;

    const SERVER_RE = /wss:\/\/([\w.-]+\/[\w-]+\/[\d-]+)/;

    function isArrayBuffer(value) {
        return value instanceof ArrayBuffer || Object.prototype.toString.call(value) === "[object ArrayBuffer]";
    }

    const isMobileDevice = typeof navigator !== "undefined" &&
        /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");

    const storage = {
        get(key, fallback = null) {
            try {
                const v = localStorage.getItem(key);
                return v === null ? fallback : v;
            } catch (e) { return fallback; }
        },
        set(key, value) {
            try { localStorage.setItem(key, value); } catch (e) {}
        }
    };

    class Entity {
        constructor() {
            this.id = 0;
            this.x = 0;
            this.y = 0;
            this.size = 0;
            this.name = "";
            this.isVirus = false;
            this.isPellet = false;
            this.isFriend = false;
        }
    }

    class Reader {
        constructor(buffer) {
            this.dataView = new DataView(buffer);
            this.byteOffset = 0;
            this.bufferLength = buffer.byteLength;
        }
        remaining() { return this.bufferLength - this.byteOffset; }
        hasMore() { return this.byteOffset < this.bufferLength; }
        readUint8() {
            if (this.remaining() < 1) return 0;
            return this.dataView.getUint8(this.byteOffset++);
        }
        readUint16() {
            if (this.remaining() < 2) return 0;
            const v = this.dataView.getUint16(this.byteOffset, true);
            this.byteOffset += 2;
            return v;
        }
        readInt32() {
            if (this.remaining() < 4) return 0;
            const v = this.dataView.getInt32(this.byteOffset, true);
            this.byteOffset += 4;
            return v;
        }
        readUint32() {
            if (this.remaining() < 4) return 0;
            const v = this.dataView.getUint32(this.byteOffset, true);
            this.byteOffset += 4;
            return v;
        }
        readFloat64() {
            if (this.remaining() < 8) return 0;
            const v = this.dataView.getFloat64(this.byteOffset, true);
            this.byteOffset += 8;
            return v;
        }
        readString() {
            let result = "";
            while (this.byteOffset < this.bufferLength) {
                const c = this.dataView.getUint8(this.byteOffset++);
                if (c === 0) break;
                result += String.fromCharCode(c);
            }
            return result;
        }
        readUTF8String() {
            const bytes = [];
            while (this.byteOffset < this.bufferLength) {
                const b = this.dataView.getUint8(this.byteOffset++);
                if (b === 0) break;
                bytes.push(b);
            }
            return new TextDecoder("utf-8").decode(new Uint8Array(bytes));
        }
    }

    class Writer {
        constructor(size) {
            this.dataView = new DataView(new ArrayBuffer(size || 1000));
            this.byteOffset = 0;
        }
        ensureCapacity(extra) {
            let cap = this.dataView.buffer.byteLength;
            if (this.byteOffset + extra <= cap) return;
            while (this.byteOffset + extra > cap) cap *= 2;
            const grown = new ArrayBuffer(cap);
            new Uint8Array(grown).set(new Uint8Array(this.dataView.buffer));
            this.dataView = new DataView(grown);
        }
        writeUint8(v) { this.ensureCapacity(1); this.dataView.setUint8(this.byteOffset++, v); }
        writeInt32(v) { this.ensureCapacity(4); this.dataView.setInt32(this.byteOffset, v, true); this.byteOffset += 4; }
        writeUint32(v) { this.ensureCapacity(4); this.dataView.setUint32(this.byteOffset, v, true); this.byteOffset += 4; }
        writeUTF8String(str) {
            const bytes = new TextEncoder().encode(str);
            this.ensureCapacity(bytes.length + 1);
            for (let i = 0; i < bytes.length; i++) this.dataView.setUint8(this.byteOffset++, bytes[i]);
            this.dataView.setUint8(this.byteOffset++, 0);
        }
        toBuffer() { return this.dataView.buffer.slice(0, this.byteOffset); }
    }

    const diag = { closes: {}, recycled: {}, resets: 0, op85: 0, deaths: 0 };
    const stormGuard = { recent: [], episodes: [], cooldownUntil: 0 };

    function noteCloseForStorm() {
        const now = Date.now();
        stormGuard.recent.push(now);
        while (stormGuard.recent.length && now - stormGuard.recent[0] > 1000) stormGuard.recent.shift();
        const total = Math.max(bots.length, 1);
        const threshold = Math.max(15, Math.ceil(total * 0.4));
        if (stormGuard.recent.length >= threshold) {
            const lastEpisode = stormGuard.episodes[stormGuard.episodes.length - 1];
            if (!lastEpisode || now - lastEpisode > 1500) stormGuard.episodes.push(now);
        }
        while (stormGuard.episodes.length && now - stormGuard.episodes[0] > 20000) stormGuard.episodes.shift();
        if (stormGuard.episodes.length >= 2) stormGuard.cooldownUntil = now + 8000;
    }

    const connector = {
        queue: [],
        active: new Set(),
        timer: null,
        spacing: 50,
        maxInflight: 3,
        enqueue(bot) {
            if (bot.queued) return;
            bot.queued = true;
            this.queue.push(bot);
            if (!this.timer) this.timer = setInterval(() => this.tick(), this.spacing);
        },
        release(bot) {
            this.active.delete(bot);
        },
        remove(bot) {
            this.active.delete(bot);
            if (!bot.queued) return;
            bot.queued = false;
            const i = this.queue.indexOf(bot);
            if (i !== -1) this.queue.splice(i, 1);
        },
        tick() {
            for (const b of this.active) {
                if (!b.ws || b.ws.readyState !== 0) this.active.delete(b);
            }
            if (this.active.size >= this.maxInflight) return;
            const bot = this.queue.shift();
            if (!bot) {
                clearInterval(this.timer);
                this.timer = null;
                return;
            }
            bot.queued = false;
            this.active.add(bot);
            try { bot.open(); } catch (e) { this.active.delete(bot); }
        }
    };

    class Bot {
        constructor(config) {
            this.config = config;
            this.ws = null;
            this.serverUrl = null;
            this.stopped = false;
            this.queued = false;
            this.connected = false;
            this.isAlive = false;
            this.moveInt = null;
            this.connectTimeout = null;
            this.errorTimeout = null;
            this.reconnectTimeout = null;
            this.respawnTimeout = null;
            this.isReconnecting = false;
            this.connectionAttempts = 0;
            this.reconnectBase = 400;
            this.reconnectStep = 400;
            this.reconnectMax = 3000;
            this.connectionTimeout = 12000;
            this.handshakeTimeout = 15000;
            this.spawnRetry = 3000;
            this.stallTimeout = 25000;
            this.clientVersion = config.clientVersion;
            this.protocolVersion = config.protocolVersion;
            this.biggerPlayerAvoidanceRange = 1.15;
            this.avoidanceDistance = 1;
            this.moveInterval = config.moveInterval || (isMobileDevice ? 50 : 40);
            this.pelletCacheMs = isMobileDevice ? 1500 : 1000;
            this.name = storage.get("sez-bot-tag") || "SezBots";
            if (!storage.get("sez-bot-tag")) storage.set("sez-bot-tag", "SezBots");
            this.resetState();
            if (!config.testMode) this.requestConnect();
        }

        resetState() {
            this.stopMoveLoop();
            this.isAlive = false;
            this.connected = false;
            this.spawnReady = false;
            this.spawnTries = 0;
            this.lastSpawnAt = 0;
            this.lastMessageAt = Date.now();
            this.stateSince = Date.now();
            this.offsetX = 0;
            this.offsetY = 0;
            this.cells = new Map();
            this.pellets = new Map();
            this.pelletCache = null;
            this.ownSet = new Set();
            this.myCellIDs = [];
            this.encryptionKey = 0;
            this.decryptionKey = 0;
            this.serverVersion = null;
            this.followMouse = !(this.config.botAi || this.config.vShield || this.config.emgMode);
            this.fleeing = false;
            this._scanResult = {
                bigger: null, biggerDist: Infinity,
                smaller: null, smallerDist: Infinity,
                pellet: null, pelletDist: Infinity,
                nearPellet: null, nearPelletDist: Infinity,
                virus: null, virusDist: Infinity,
                player: null, playerDist: Infinity
            };
            this._botState = { x: 0, y: 0, size: 0 };
        }

        clearTimers() {
            for (const k of ["connectTimeout", "errorTimeout", "reconnectTimeout", "respawnTimeout"]) {
                if (this[k]) { clearTimeout(this[k]); this[k] = null; }
            }
            this.isReconnecting = false;
        }

        detachSocket() {
            connector.release(this);
            const ws = this.ws;
            this.ws = null;
            if (ws) {
                ws.onopen = ws.onclose = ws.onerror = ws.onmessage = null;
                try { ws.close(); } catch (e) {}
            }
        }

        requestConnect() {
            this.clearTimers();
            connector.remove(this);
            this.detachSocket();
            this.resetState();
            if (this.stopped || !this.config.startedBots) return;
            connector.enqueue(this);
        }

        open() {
            if (this.stopped || !this.config.startedBots) { connector.release(this); return; }
            if (!this.config.agarServer) { connector.release(this); this.scheduleReconnect(); return; }
            try {
                this.serverUrl = this.config.agarServer;
                this.clientVersion = this.config.clientVersion;
                this.protocolVersion = this.config.protocolVersion;
                const ws = new WebSocket(this.serverUrl);
                ws.__sez = true;
                ws.binaryType = "arraybuffer";
                ws.onopen = () => this.onopen(ws);
                ws.onclose = (ev) => this.onclose(ws, ev);
                ws.onerror = () => this.onerror(ws);
                ws.onmessage = (e) => this.onmessage(ws, e);
                this.ws = ws;
                this.stateSince = Date.now();
                this.connectionAttempts++;
                this.connectTimeout = setTimeout(() => {
                    if (ws.readyState === WebSocket.CONNECTING) { try { ws.close(); } catch (e) {} }
                }, this.connectionTimeout);
            } catch (e) {
                connector.release(this);
                this.scheduleReconnect();
            }
        }

        scheduleReconnect() {
            if (this.stopped || !this.config.startedBots || this.isReconnecting) return;
            this.isReconnecting = true;
            let delay = Math.min(this.reconnectBase + this.connectionAttempts * this.reconnectStep, this.reconnectMax) + Math.random() * 600;
            const now = Date.now();
            if (now < stormGuard.cooldownUntil) {
                delay += Math.min(stormGuard.cooldownUntil - now, 8000) * 0.5 + Math.random() * 1500;
            }
            this.reconnectTimeout = setTimeout(() => {
                this.isReconnecting = false;
                this.requestConnect();
            }, delay);
        }

        recycle(reason) {
            diag.recycled[reason] = (diag.recycled[reason] || 0) + 1;
            this.clearTimers();
            this.detachSocket();
            this.connected = false;
            this.isAlive = false;
            this.stopMoveLoop();
            this.scheduleReconnect();
        }

        check(now) {
            if (this.stopped || !this.config.startedBots) return;
            const ws = this.ws;
            if (!ws) {
                if (!this.isReconnecting && !this.queued) this.requestConnect();
                return;
            }
            if (ws.readyState === WebSocket.CONNECTING) {
                if (now - this.stateSince > this.connectionTimeout + 2000) this.recycle('connect');
                return;
            }
            if (ws.readyState !== WebSocket.OPEN) {
                if (!this.isReconnecting && now - this.stateSince > 3000) this.recycle('closing');
                return;
            }
            if (this.isAlive) {
                if (now - this.lastMessageAt > this.stallTimeout) this.recycle('stall');
                return;
            }
            if (this.spawnReady) {
                if (now - this.lastSpawnAt > this.spawnRetry) {
                    if (this.spawnTries < 3) {
                        this.spawnTries++;
                        this.sendSpawn();
                    } else {
                        this.recycle('nospawn');
                    }
                }
            } else if (now - this.stateSince > this.handshakeTimeout) {
                this.recycle('handshake');
            }
        }

        onopen(ws) {
            if (ws !== this.ws) return;
            connector.release(this);
            this.connected = true;
            this.stateSince = Date.now();
            this.lastMessageAt = Date.now();
            this.sendProtocolVersion();
            this.sendClientVersion();
        }

        onclose(ws, ev) {
            if (ws !== this.ws) return;
            connector.release(this);
            const code = ev && ev.code;
            diag.closes[code] = (diag.closes[code] || 0) + 1;
            noteCloseForStorm();
            this.connected = false;
            this.isAlive = false;
            this.stateSince = Date.now();
            this.stopMoveLoop();
            this.scheduleReconnect();
        }

        onerror(ws) {
            if (ws !== this.ws) return;
            this.errorTimeout = setTimeout(() => {
                try { ws.close(); } catch (e) {}
            }, 1000);
        }

        onmessage(ws, event) {
            if (ws !== this.ws) return;
            this.lastMessageAt = Date.now();
            let data = event.data;
            if (!isArrayBuffer(data)) return;
            if (this.decryptionKey) data = this.xorBuffer(data, this.decryptionKey ^ this.clientVersion);
            this.handleBuffer(data);
        }

        send(buffer) {
            const ws = this.ws;
            if (!ws || ws.readyState !== WebSocket.OPEN) return;
            if (this.encryptionKey) {
                buffer = this.xorBuffer(buffer, this.encryptionKey);
                this.encryptionKey = this.rotateKey(this.encryptionKey);
            }
            ws.send(buffer);
        }

        startMoveLoop() {
            this.stopMoveLoop();
            this.moveInt = setInterval(() => this.move(), this.moveInterval);
        }

        stopMoveLoop() {
            if (this.moveInt) { clearInterval(this.moveInt); this.moveInt = null; }
        }

        closeSoon() {
            const ws = this.ws;
            setTimeout(() => { try { if (ws) ws.close(); } catch (e) {} }, 1000);
        }

        handleBuffer(buffer) {
            try {
                if (!buffer || buffer.byteLength < 1) return;
                const reader = new Reader(buffer);
                const type = reader.readUint8();

                switch (type) {
                    case 18:
                        diag.resets++;
                        this.cells.clear();
                        this.pellets.clear();
                        this.ownSet.clear();
                        this.myCellIDs.length = 0;
                        this.markDead();
                        break;
                    case 85:
                        diag.op85++;
                        this.closeSoon();
                        break;
                    case 32:
                        if (reader.remaining() >= 4) {
                            const id = reader.readUint32();
                            if (!this.myCellIDs.includes(id)) this.myCellIDs.push(id);
                            this.ownSet.add(id);
                        }
                        if (!this.isAlive) {
                            this.isAlive = true;
                            this.connectionAttempts = 0;
                            this.spawnTries = 0;
                            this.stateSince = Date.now();
                            this.startMoveLoop();
                        }
                        break;
                    case 241:
                        if (reader.remaining() >= 4) {
                            this.decryptionKey = reader.readUint32();
                            this.serverVersion = reader.readString();
                            const match = this.serverUrl && this.serverUrl.match(SERVER_RE);
                            if (match) this.encryptionKey = this.murmur2(match[1] + this.serverVersion, 255);
                        }
                        break;
                    case 242:
                        this.spawnReady = true;
                        this.sendSpawn();
                        break;
                    case 255:
                        if (reader.remaining() >= 4) {
                            const outSize = reader.readUint32();
                            if (outSize > 0 && outSize <= 8 * 1024 * 1024) {
                                const out = this.uncompressMessage(new Uint8Array(buffer, 5), new Uint8Array(outSize));
                                this.handleMessage(out.buffer);
                            }
                        }
                        break;
                }
            } catch (e) {}
        }

        handleMessage(buffer) {
            try {
                if (!buffer || buffer.byteLength < 1) return;
                const reader = new Reader(buffer);
                const type = reader.readUint8();
                if (type === 16) this.updateNodes(reader);
                else if (type === 64) this.updateOffset(reader);
            } catch (e) {}
        }

        updateOffset(reader) {
            if (reader.remaining() < 32) return;
            const minX = reader.readFloat64();
            const minY = reader.readFloat64();
            const maxX = reader.readFloat64();
            const maxY = reader.readFloat64();
            if (maxX - minX > 14000) this.offsetX = (maxX + minX) / 2;
            if (maxY - minY > 14000) this.offsetY = (maxY + minY) / 2;
        }

        removeCell(id) {
            this.cells.delete(id);
            this.pellets.delete(id);
            this.ownSet.delete(id);
            const i = this.myCellIDs.indexOf(id);
            if (i !== -1) this.myCellIDs.splice(i, 1);
        }

        markDead() {
            if (!this.isAlive) return;
            diag.deaths++;
            this.isAlive = false;
            this.spawnTries = 0;
            this.stateSince = Date.now();
            this.stopMoveLoop();
            this.followMouse = !(this.config.botAi || this.config.vShield || this.config.emgMode);
            this.fleeing = false;
            this.respawnTimeout = setTimeout(() => this.sendSpawn(), 100);
        }

        updateNodes(reader) {
            if (reader.remaining() < 2) return;

            const eatCount = reader.readUint16();
            for (let i = 0; i < eatCount; i++) {
                if (reader.remaining() < 8) return;
                reader.readUint32();
                this.removeCell(reader.readUint32());
            }

            while (reader.remaining() >= 4) {
                const id = reader.readUint32();
                if (id === 0) break;
                if (reader.remaining() < 11) return;

                let entity = this.cells.get(id) || this.pellets.get(id);
                if (!entity) {
                    entity = new Entity();
                    entity.id = id;
                }
                entity.x = reader.readInt32();
                entity.y = reader.readInt32();
                entity.size = reader.readUint16();

                const flags = reader.readUint8();
                const extendedFlags = flags & 128 ? reader.readUint8() : 0;

                if (flags & 1) entity.isVirus = true;
                if (flags & 2) { if (reader.remaining() < 3) return; reader.byteOffset += 3; }
                if (flags & 4) reader.readString();
                if (flags & 8) entity.name = reader.readUTF8String();
                if (extendedFlags & 1) entity.isPellet = true;
                if (extendedFlags & 2) entity.isFriend = true;
                if (extendedFlags & 4) { if (reader.remaining() < 4) return; reader.byteOffset += 4; }
                if (entity.isPellet) this.pellets.set(id, entity);
                else this.cells.set(id, entity);
            }

            if (reader.remaining() >= 2) {
                const removed = reader.readUint16();
                for (let i = 0; i < removed && reader.remaining() >= 4; i++) {
                    this.removeCell(reader.readUint32());
                }
            }

            if (this.isAlive && this.myCellIDs.length === 0) this.markDead();
        }

        nearestPellet(bot, now) {
            const c = this.pelletCache;
            if (c && now - c.at < this.pelletCacheMs) {
                const cached = this.pellets.get(c.id);
                if (cached) return cached;
            }
            let best = null, bestD = Infinity;
            for (const e of this.pellets.values()) {
                if (e.isFriend) continue;
                const dx = e.x - bot.x;
                const dy = e.y - bot.y;
                const d = dx * dx + dy * dy;
                if (d < bestD) { bestD = d; best = e; }
            }
            this.pelletCache = best ? { id: best.id, at: now } : null;
            return best;
        }

        massOf(size) {
            return (size * size) / 100;
        }

        canPopVirus(size) {
            return this.massOf(size) >= 132;
        }

        scan(bot, now) {
            const r = this._scanResult;
            r.bigger = null; r.biggerDist = Infinity;
            r.smaller = null; r.smallerDist = Infinity;
            r.pellet = null; r.pelletDist = Infinity;
            r.nearPellet = null; r.nearPelletDist = Infinity;
            r.virus = null; r.virusDist = Infinity;
            r.player = null; r.playerDist = Infinity;

            const playerName = this.config.playerName;
            const playerCellIds = this.config.playerCellIds;
            const canIdentifyPlayer = playerName && playerName !== this.name;
            const biggerThreshold = bot.size * this.biggerPlayerAvoidanceRange;
            let bigger = null, biggerD2 = Infinity;
            let smaller = null, smallerD2 = Infinity;
            let virus = null, virusD2 = Infinity;
            let player = null, playerD2 = Infinity;

            for (const e of this.cells.values()) {
                if (e.isPellet || e.isFriend || this.ownSet.has(e.id)) continue;
                const dx = e.x - bot.x;
                const dy = e.y - bot.y;
                const d2 = dx * dx + dy * dy;

                const isPlayerCell = !e.isVirus && (
                    (playerCellIds && playerCellIds.has(e.id)) ||
                    (canIdentifyPlayer && e.name === playerName)
                );
                if (isPlayerCell) {
                    if (d2 < playerD2) { playerD2 = d2; player = e; }
                    continue;
                }

                if (e.isVirus) {
                    if (bot.size > e.size * 1.32 && d2 < virusD2) { virusD2 = d2; virus = e; }
                } else if (e.name !== this.name) {
                    if (e.size > biggerThreshold) {
                        if (d2 < biggerD2) { biggerD2 = d2; bigger = e; }
                    } else if (e.size < bot.size) {
                        if (d2 < smallerD2) { smallerD2 = d2; smaller = e; }
                    }
                }
            }

            if (bigger) { r.bigger = bigger; r.biggerDist = Math.max(0, Math.sqrt(biggerD2) - (bot.size + bigger.size)); }
            if (smaller) { r.smaller = smaller; r.smallerDist = Math.max(0, Math.sqrt(smallerD2) - (bot.size + smaller.size)); }
            if (virus) { r.virus = virus; r.virusDist = Math.max(0, Math.sqrt(virusD2) - (bot.size + virus.size)); }
            if (player) { r.player = player; r.playerDist = Math.max(0, Math.sqrt(playerD2) - (bot.size + player.size)); }

            r.pellet = this.nearestPellet(bot, now);
            if (r.pellet) {
                const dx = r.pellet.x - bot.x;
                const dy = r.pellet.y - bot.y;
                const centerDist = Math.sqrt(dx * dx + dy * dy);
                r.pelletDist = centerDist;
                const nearRadius = Math.max(60, bot.size * 1.1);
                if (centerDist <= nearRadius) {
                    r.nearPellet = r.pellet;
                    r.nearPelletDist = centerDist;
                }
            }
            return r;
        }

        shouldFlee(enemy, dist, enterRange) {
            if (!enemy) { this.fleeing = false; return false; }
            if (this.fleeing) {
                if (dist > enterRange * 1.5) { this.fleeing = false; return false; }
                return true;
            }
            if (dist < enterRange) { this.fleeing = true; return true; }
            return false;
        }

        farmTarget(bot, s) {
            if (s.pellet) return { x: s.pellet.x, y: s.pellet.y, reason: "food" };
            const randomX = Math.floor(1337 * Math.random());
            const randomY = Math.floor(1337 * Math.random());
            return {
                x: bot.x + (Math.random() > 0.5 ? randomX : -randomX),
                y: bot.y + (Math.random() > 0.5 ? randomY : -randomY),
                reason: "random"
            };
        }

        getPlayerTarget(bot, s) {
            if (s.player) return { x: s.player.x, y: s.player.y, reason: "player" };
            if (clientTarget.at) return { x: clientTarget.x, y: clientTarget.y, reason: "cursor" };
            const c = this.config.cords;
            if (this.config.cordsAbsolute) return { x: c.x, y: c.y, reason: "cursor" };
            if (c.x || c.y) return { x: c.x + this.offsetX, y: c.y + this.offsetY, reason: "cursor" };
            return null;
        }

        opportunisticFood(bot, s, target) {
            if (this.config.emgMode || !target || target.reason === "flee") return target;
            const p = s.nearPellet;
            if (!p) return target;
            if (s.bigger && s.biggerDist < Math.max(bot.size * 1.2, 90)) return target;
            const dx = p.x - bot.x;
            const dy = p.y - bot.y;
            const pd = Math.sqrt(dx * dx + dy * dy) || 1;
            const tx = target.x - bot.x;
            const ty = target.y - bot.y;
            const td = Math.sqrt(tx * tx + ty * ty) || 1;
            const dot = (dx * tx + dy * ty) / (pd * td);
            if (dot < 0.15) return target;
            return { x: p.x, y: p.y, reason: "food" };
        }

        emgTarget(bot, s, maxCell) {
            const target = this.getPlayerTarget(bot, s);
            if (!target) return null;

            let ax = target.x - bot.x;
            let ay = target.y - bot.y;
            const targetDist = Math.sqrt(ax * ax + ay * ay);

            if (s.player && maxCell > s.player.size) {
                const standoff = (maxCell + s.player.size) * 1.15;
                if (targetDist <= standoff) {
                    return { x: bot.x, y: bot.y, reason: "emg-hold" };
                }
            }

            if (targetDist < Math.max(12, bot.size * 0.35)) {
                return { x: target.x, y: target.y, reason: "emg-arrived" };
            }

            ax /= targetDist || 1;
            ay /= targetDist || 1;

            let rx = 0, ry = 0;
            const dangerRange = Math.max(bot.size * 1.6, 140);

            const addThreat = (threat, edgeDist, weightBase) => {
                const dx = bot.x - threat.x;
                const dy = bot.y - threat.y;
                const d = Math.sqrt(dx * dx + dy * dy) || 1;
                const ux = dx / d;
                const uy = dy / d;
                const ahead = -(ux * ax + uy * ay);
                if (ahead < -0.25 && edgeDist > bot.size * 0.5) return;
                const perpX = -ay;
                const perpY = ax;
                const lateral = ux * perpX + uy * perpY;
                const side = lateral >= 0 ? 1 : -1;
                const weight = weightBase * (1 + Math.max(0, 1 - edgeDist / dangerRange));
                rx += perpX * side * weight;
                ry += perpY * side * weight;
                if (ahead > 0.35) {
                    rx -= ax * weight * 0.2;
                    ry -= ay * weight * 0.2;
                }
            };

            if (s.bigger && s.biggerDist < dangerRange) addThreat(s.bigger, s.biggerDist, 2.2);
            if (s.virus && this.canPopVirus(maxCell) && s.virusDist < dangerRange) addThreat(s.virus, s.virusDist, 2.0);

            let vx = ax + rx;
            let vy = ay + ry;
            let vlen = Math.sqrt(vx * vx + vy * vy);
            if (vlen < 0.05) {
                vx = -ay;
                vy = ax;
                vlen = Math.sqrt(vx * vx + vy * vy) || 1;
            }
            const step = Math.max(400, bot.size * 4);
            return {
                x: bot.x + (vx / vlen) * step,
                y: bot.y + (vy / vlen) * step,
                reason: "emg"
            };
        }

        decideTarget(bot, s, maxCell, cellCount) {
            const cfg = this.config;
            const detectionRange = bot.size * 1.5;
            const detectionRange2 = bot.size * 1.2;

            if (cfg.emgMode) {
                this.fleeing = false;
                return this.emgTarget(bot, s, maxCell) || this.farmTarget(bot, s);
            }

            if (cfg.vShield && s.virus && this.canPopVirus(maxCell)) {
                this.fleeing = false;
                return { x: s.virus.x, y: s.virus.y, reason: "vshield" };
            }

            if (this.followMouse) {
                if (this.canPopVirus(maxCell)) {
                    this.fleeing = false;
                    const absolute = cfg.cordsAbsolute;
                    const target = {
                        x: cfg.cords.x + (absolute ? 0 : this.offsetX),
                        y: cfg.cords.y + (absolute ? 0 : this.offsetY),
                        reason: "follow"
                    };
                    return this.opportunisticFood(bot, s, target);
                }
                if (this.shouldFlee(s.bigger, s.biggerDist, this.avoidanceDistance + detectionRange)) {
                    return {
                        x: bot.x + (bot.x - s.bigger.x),
                        y: bot.y + (bot.y - s.bigger.y),
                        reason: "flee"
                    };
                }
                if (s.virus && s.bigger) return null;
                return this.opportunisticFood(bot, s, this.farmTarget(bot, s));
            }

            if (cellCount > 1) {
                return this.opportunisticFood(bot, s, this.farmTarget(bot, s));
            }
            if (this.shouldFlee(s.bigger, s.biggerDist, this.avoidanceDistance + detectionRange2)) {
                return {
                    x: bot.x + (bot.x - s.bigger.x),
                    y: bot.y + (bot.y - s.bigger.y),
                    reason: "flee"
                };
            }
            if (s.smaller && s.smaller.size <= bot.size * 0.83) {
                return this.opportunisticFood(bot, s, {
                    x: s.smaller.x,
                    y: s.smaller.y,
                    reason: "chase"
                });
            }
            return this.opportunisticFood(bot, s, this.farmTarget(bot, s));
        }

        move() {
            if (!this.isAlive || this.myCellIDs.length === 0) return;

            let sx = 0, sy = 0, n = 0, size = 0, maxCell = 0;
            for (const id of this.myCellIDs) {
                const c = this.cells.get(id);
                if (!c) continue;
                sx += c.x; sy += c.y; size += c.size; n++;
                if (c.size > maxCell) maxCell = c.size;
            }
            if (!n) return;
            const bot = this._botState;
            bot.x = sx / n;
            bot.y = sy / n;
            bot.size = size;
            const s = this.scan(bot, Date.now());
            const target = this.decideTarget(bot, s, maxCell, this.myCellIDs.length);
            if (target) this.moveTo(target.x, target.y);
        }

        sendProtocolVersion() {
            const ws = this.ws;
            if (!ws || ws.readyState !== WebSocket.OPEN) return;
            const w = new Writer(5);
            w.writeUint8(254);
            w.writeUint32(this.protocolVersion);
            ws.send(w.toBuffer());
        }

        sendClientVersion() {
            const ws = this.ws;
            if (!ws || ws.readyState !== WebSocket.OPEN) return;
            const w = new Writer(5);
            w.writeUint8(255);
            w.writeUint32(this.clientVersion);
            ws.send(w.toBuffer());
        }

        sendSpawn() {
            this.lastSpawnAt = Date.now();
            const w = new Writer(this.name.length * 4 + 2);
            w.writeUint8(0);
            w.writeUTF8String(this.name);
            this.send(w.toBuffer());
        }

        moveTo(x, y) {
            const buf = new ArrayBuffer(13);
            const dv = new DataView(buf);
            dv.setUint8(0, 16);
            dv.setInt32(1, Number.isFinite(x) ? Math.round(x) : 0, true);
            dv.setInt32(5, Number.isFinite(y) ? Math.round(y) : 0, true);
            dv.setUint32(9, this.decryptionKey, true);
            this.send(buf);
        }

        averageCellSize() {
            let total = 0, n = 0;
            for (const id of this.myCellIDs) {
                const c = this.cells.get(id);
                if (c) { total += c.size; n++; }
            }
            return n ? total / n : 0;
        }

        split() {
            if (this.isAlive && this.averageCellSize() >= 80) this.send(new Uint8Array([17]).buffer);
        }

        eject() {
            if (this.isAlive && this.averageCellSize() >= 80) this.send(new Uint8Array([21]).buffer);
        }

        rotateKey(key) {
            key = Math.imul(key, 1540483477) >> 0;
            key = Math.imul(key >>> 24 ^ key, 1540483477) >> 0 ^ 114296087;
            key = Math.imul(key >>> 13 ^ key, 1540483477) >> 0;
            return key >>> 15 ^ key;
        }

        xorBuffer(buffer, key) {
            try {
                const dv = new DataView(buffer);
                for (let i = 0; i < dv.byteLength; i++) {
                    dv.setUint8(i, dv.getUint8(i) ^ key >>> i % 4 * 8 & 255);
                }
                return buffer;
            } catch (e) { return buffer; }
        }

        uncompressMessage(compressed, output) {
            try {
                for (let i = 0, j = 0; i < compressed.length;) {
                    const token = compressed[i++];
                    let literalLength = token >> 4;
                    if (literalLength > 0) {
                        let ext = literalLength + 240;
                        for (; ext === 255;) {
                            if (i >= compressed.length) return output;
                            ext = compressed[i++];
                            literalLength += ext;
                        }
                        const end = Math.min(i + literalLength, compressed.length);
                        const n = Math.min(end - i, output.length - j);
                        if (n > 0) output.set(compressed.subarray(i, i + n), j);
                        j += end - i;
                        i = end;
                        if (i === compressed.length) return output;
                    }
                    if (i + 1 >= compressed.length) return output;
                    const offset = compressed[i++] | compressed[i++] << 8;
                    if (offset === 0 || offset > j) return output;
                    let matchLength = token & 15;
                    let ext = matchLength + 240;
                    for (; ext === 255;) {
                        if (i >= compressed.length) return output;
                        ext = compressed[i++];
                        matchLength += ext;
                    }
                    let pos = j - offset;
                    const end = Math.min(j + matchLength + 4, output.length);
                    for (; j < end;) output[j++] = output[pos++];
                }
                return output;
            } catch (e) { return output; }
        }

        murmur2(str, seed) {
            let length = str.length;
            let h = seed ^ length;
            let i = 0;
            let k;
            while (length >= 4) {
                k = str.charCodeAt(i) & 255 | (str.charCodeAt(++i) & 255) << 8 | (str.charCodeAt(++i) & 255) << 16 | (str.charCodeAt(++i) & 255) << 24;
                k = (k & 65535) * 1540483477 + (((k >>> 16) * 1540483477 & 65535) << 16);
                k ^= k >>> 24;
                k = (k & 65535) * 1540483477 + (((k >>> 16) * 1540483477 & 65535) << 16);
                h = (h & 65535) * 1540483477 + (((h >>> 16) * 1540483477 & 65535) << 16) ^ k;
                length -= 4;
                ++i;
            }
            switch (length) {
                case 3: h ^= (str.charCodeAt(i + 2) & 255) << 16;
                case 2: h ^= (str.charCodeAt(i + 1) & 255) << 8;
                case 1: h ^= str.charCodeAt(i) & 255;
                    h = (h & 65535) * 1540483477 + (((h >>> 16) * 1540483477 & 65535) << 16);
            }
            h ^= h >>> 13;
            h = (h & 65535) * 1540483477 + (((h >>> 16) * 1540483477 & 65535) << 16);
            h ^= h >>> 15;
            return h >>> 0;
        }

        stop() {
            this.stopped = true;
            connector.remove(this);
            this.clearTimers();
            this.stopMoveLoop();
            this.detachSocket();
            this.connected = false;
            this.isAlive = false;
        }
    }

    const defaultBotCount = isMobileDevice ? 50 : 150;

    const botConfig = {
        botAi: false,
        vShield: false,
        emgMode: storage.get("sez-emg") === "1",
        playerName: "",
        playerCellIds: new Set(),
        keybinds: { modeKey: "F", feedKey: "C", splitKey: "X", vShieldKey: "V", emgKey: "E" },
        cords: { x: 0, y: 0 },
        cordsAbsolute: false,
        moveInterval: isMobileDevice ? 50 : 40,
        botCount: (() => {
            const saved = parseInt(storage.get("sez-bot-qty"));
            return saved ? Math.min(200, Math.max(1, saved)) : defaultBotCount;
        })(),
        agarServer: null,
        clientVersion: (() => {
            const v = parseInt(storage.get("sez-client-version"));
            return v > 1000 ? v : 31116;
        })(),
        protocolVersion: (() => {
            const v = parseInt(storage.get("sez-protocol-version"));
            return v > 0 && v < 1000 ? v : 23;
        })(),
        stoppedBots: true,
        startedBots: false
    };

    const clientTarget = { x: 0, y: 0, at: 0 };

    const bots = [];
    let superviseTimer = null;
    let isStarting = false;
    let isStopping = false;
    let hasRun = false;
    let startTime = null;
    let notice = null;

    function showNotice(text, ms = 3000) {
        notice = { text, until: Date.now() + ms };
        render();
    }

    function startBots(action) {
        if (isStarting || isStopping) {
            if (isStopping) showNotice("Stopping...");
            return;
        }

        if ((action === "stfinish" || action === "start") && !botConfig.startedBots) {
            if (!botConfig.agarServer) {
                showNotice("Join a game first");
                return;
            }
            isStarting = true;
            notice = null;
            botConfig.startedBots = true;
            botConfig.stoppedBots = false;
            hasRun = true;
            startTime = Date.now();
            updateBotCount();
            isStarting = false;
            render();
        } else if (action === "stop" && botConfig.startedBots) {
            isStopping = true;
            notice = null;
            botConfig.startedBots = false;
            botConfig.stoppedBots = true;
            botConfig.botAi = false;
            botConfig.vShield = false;
            startTime = null;
            clearInterval(superviseTimer);
            superviseTimer = null;
            const reduce = setInterval(() => {
                if (bots.length > 0) {
                    bots.pop().stop();
                } else {
                    clearInterval(reduce);
                    isStopping = false;
                    render();
                }
            }, 10);
            render();
        }
    }

    function supervise() {
        if (!botConfig.startedBots || isStopping) return;
        while (bots.length < botConfig.botCount) bots.push(new Bot(botConfig));
        while (bots.length > botConfig.botCount) bots.pop().stop();
        const now = Date.now();
        for (const b of bots) {
            try { b.check(now); } catch (e) {}
        }
    }

    function updateBotCount() {
        if (!botConfig.startedBots) return;
        while (bots.length < botConfig.botCount) bots.push(new Bot(botConfig));
        while (bots.length > botConfig.botCount) bots.pop().stop();
        if (!superviseTimer) superviseTimer = setInterval(supervise, 1000);
    }

    function applyFollowMode() {
        const follow = !botConfig.botAi && !botConfig.vShield && !botConfig.emgMode;
        bots.forEach((b) => { b.followMouse = follow; });
    }

    function toggleAI() {
        botConfig.botAi = !botConfig.botAi;
        if (botConfig.botAi) {
            botConfig.vShield = false;
            botConfig.emgMode = false;
            storage.set("sez-emg", "0");
        }
        applyFollowMode();
        render();
    }

    function toggleVShield() {
        botConfig.vShield = !botConfig.vShield;
        if (botConfig.vShield) {
            botConfig.botAi = false;
            botConfig.emgMode = false;
            storage.set("sez-emg", "0");
        }
        applyFollowMode();
        render();
    }

    function toggleEMG() {
        botConfig.emgMode = !botConfig.emgMode;
        if (botConfig.emgMode) {
            botConfig.botAi = false;
            botConfig.vShield = false;
        }
        storage.set("sez-emg", botConfig.emgMode ? "1" : "0");
        applyFollowMode();
        render();
    }

    function installMouseTracker() {
        if (window.__sezBots) return;
        let lastMouseX = 0, lastMouseY = 0;
        let worldX = 0, worldY = 0;
        let worldSrc = 'cam';
        let cameraFound = false;
        let camKey = null;
        let lastScan = 0;
        function camWorld(cam) {
            if (cam && typeof cam.x === 'number' && typeof cam.y === 'number' && typeof cam.scale === 'number') {
                if (cam.scale > 0 && cam.scale < 100 && Math.abs(cam.x) < 1000000) {
                    const wx = (lastMouseX - cam.x) / cam.scale;
                    const wy = (lastMouseY - cam.y) / cam.scale;
                    if (Math.abs(wx) < 50000 && Math.abs(wy) < 50000) return { x: wx, y: wy };
                }
            }
            return null;
        }
        function getMouseWorldPosition() {
            try {
                if (clientTarget.at && Date.now() - clientTarget.at < 1500) return null;
                if (window.app && window.app.unitManager && window.app.unitManager.activeUnit) {
                    const unit = window.app.unitManager.activeUnit;
                    if (unit.cursor && typeof unit.cursor.x === 'number' && typeof unit.cursor.y === 'number') {
                        return { x: unit.cursor.x, y: unit.cursor.y, src: 'app' };
                    }
                }
                if (window.app && window.app.mouse) {
                    const mouse = window.app.mouse;
                    if (typeof mouse.x === 'number' && typeof mouse.y === 'number' && Math.abs(mouse.x) < 50000 && Math.abs(mouse.y) < 50000) {
                        return { x: mouse.x, y: mouse.y, src: 'app' };
                    }
                    if (typeof mouse.worldX === 'number' && typeof mouse.worldY === 'number') {
                        return { x: mouse.worldX, y: mouse.worldY, src: 'app' };
                    }
                }
                if (window.core && window.core.camera) {
                    const cam = window.core.camera;
                    if (typeof cam.x === 'number' && typeof cam.y === 'number' && typeof cam.scale === 'number') {
                        const wx = (lastMouseX - cam.x) / cam.scale;
                        const wy = (lastMouseY - cam.y) / cam.scale;
                        if (Math.abs(wx) < 50000 && Math.abs(wy) < 50000) return { x: wx, y: wy };
                    }
                }
                if (camKey) {
                    try {
                        const holder = window[camKey];
                        const p = holder && holder.camera ? camWorld(holder.camera) : null;
                        if (p) return p;
                    } catch (e) {}
                    camKey = null;
                }
                const now = Date.now();
                if (!isMobileDevice && now - lastScan >= 1000) {
                    lastScan = now;
                    for (const key in window) {
                        try {
                            const obj = window[key];
                            if (obj && typeof obj === 'object' && obj.camera) {
                                const p = camWorld(obj.camera);
                                if (p) { camKey = key; return p; }
                            }
                        } catch (e) {}
                    }
                }
                return null;
            } catch (e) { return null; }
        }
        const trackPointer = function(e) {
            const p = e.touches && e.touches[0] ? e.touches[0] : e;
            if (typeof p.clientX === 'number' && typeof p.clientY === 'number') {
                lastMouseX = p.clientX;
                lastMouseY = p.clientY;
            }
        };
        document.addEventListener('mousemove', trackPointer, true);
        document.addEventListener('pointermove', trackPointer, true);
        document.addEventListener('touchstart', trackPointer, { capture: true, passive: true });
        document.addEventListener('touchmove', trackPointer, { capture: true, passive: true });
        let lastPositionAt = 0;
        function updatePosition(ts) {
            const now = typeof ts === "number" ? ts : Date.now();
            if (now - lastPositionAt >= (isMobileDevice ? 100 : 50)) {
                lastPositionAt = now;
                try {
                    const pos = getMouseWorldPosition();
                    if (pos) { worldX = pos.x; worldY = pos.y; worldSrc = pos.src || 'cam'; if (!cameraFound) cameraFound = true; }
                } catch (e) {}
            }
            requestAnimationFrame(updatePosition);
        }
        updatePosition();
        window.__sezBots = {
            getWorldX: function() { return worldX; },
            getWorldY: function() { return worldY; },
            isReady: function() { return cameraFound; },
            getSource: function() { return worldSrc; },
            setMouse: function(x, y) { lastMouseX = x; lastMouseY = y; }
        };
    }

    function getMousePosition() {
        const tracker = window.__sezBots;
        let fallback = null;
        try {
            if (tracker && tracker.isReady()) {
                const x = tracker.getWorldX();
                const y = tracker.getWorldY();
                if (isFinite(x) && isFinite(y) && Math.abs(x) < 50000 && Math.abs(y) < 50000) {
                    if (tracker.getSource() === 'app') return { x, y, absolute: false };
                    fallback = { x, y, absolute: false };
                }
            }
        } catch (e) {}
        if (clientTarget.at) return { x: clientTarget.x, y: clientTarget.y, absolute: true };
        return fallback;
    }

    function updateMouseWorld() {
        const mp = getMousePosition();
        if (!mp) return;
        botConfig.cords.x = mp.x;
        botConfig.cords.y = mp.y;
        botConfig.cordsAbsolute = mp.absolute;
    }

    const panelId = "sez_panel_" + Math.floor(100 + Math.random() * 900);
    let uiHost = null;
    let uiRoot = null;

    const CSS = `
        *, *::before, *::after { box-sizing: border-box; }
        button, input { font-family: 'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif; margin: 0; }
        .sez-info-panel {
            box-shadow: 0 4px 24px rgba(0,0,0,0.35);
            background: rgba(10,10,20,0.55);
            position: fixed;
            top: 5px;
            left: 50%;
            transform: translateX(-50%);
            max-width: calc(100vw - 16px);
            display: flex;
            align-items: center;
            justify-content: center;
            flex-wrap: wrap;
            gap: 4px;
            font-family: 'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif;
            border: 1px solid rgba(255,255,255,0.12);
            border-radius: 14px;
            padding: 7px 10px;
            pointer-events: auto;
            backdrop-filter: blur(14px);
            touch-action: manipulation;
            -webkit-user-select: none;
            user-select: none;
        }
        .sez-status-wrap { display: flex; align-items: center; gap: 6px; }
        .sez-status-row { display: flex; align-items: center; gap: 6px; }
        .sez-brand {
            color: #ffffff; font-size: 12px; font-weight: 800; cursor: default;
            text-decoration: none; letter-spacing: 0.5px; line-height: 1;
        }
        .bot-text { color: #e0e0e0; font-size: 11px; font-weight: 500; line-height: 1; white-space: nowrap; }
        .status-indicator {
            display: inline-block; width: 8px; height: 8px; border-radius: 50%;
            flex-shrink: 0; vertical-align: middle;
        }
        .status-offline { background: #ff4d4d; box-shadow: 0 0 6px #ff4d4d88; }
        .status-running { background: #4dff88; box-shadow: 0 0 6px #4dff8888; animation: sez-pulse 1.5s infinite; }
        .status-stopped { background: #ffd966; box-shadow: 0 0 6px #ffd96688; }
        .status-green   { background: #4dff88; box-shadow: 0 0 6px #4dff8888; }
        @keyframes sez-pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.5; } }
        .stopwatch { color: #a0ffc0; font-size: 10px; font-weight: 600; display: none; letter-spacing: 1px; line-height: 1; }
        .sez-sep { width: 1px; height: 28px; background: rgba(255,255,255,0.12); margin: 0 4px; }
        .sez-stat { display: flex; flex-direction: column; align-items: center; min-width: 52px; }
        .sez-stat-label { color: rgba(255,255,255,0.45); font-size: 9px; text-transform: uppercase; letter-spacing: .5px; }
        .sez-stat-value { color: #fff; font-size: 13px; font-weight: 700; }
        .bot-button, .small-button {
            color: #ffffff; border: 1px solid rgba(255,255,255,0.18); cursor: pointer; border-radius: 10px;
            transition: background 0.2s, transform 0.15s, box-shadow 0.2s;
            display: inline-flex; align-items: center; justify-content: center;
            backdrop-filter: blur(8px); white-space: nowrap;
            min-height: 32px; touch-action: manipulation; -webkit-tap-highlight-color: transparent;
        }
        .bot-button { background: rgba(255,255,255,0.07); padding: 7px 14px; font-size: 11px; font-weight: 700; gap: 5px; }
        .small-button { background: rgba(255,255,255,0.06); padding: 6px 10px; font-size: 10px; font-weight: 600; gap: 3px; }
        .bot-button:hover, .small-button:hover {
            background: rgba(255,255,255,0.13); transform: scale(1.05); box-shadow: 0 3px 12px rgba(255,255,255,0.15);
        }
        .bot-button.start-btn { background: rgba(77,255,136,0.15); border-color: rgba(77,255,136,0.35); color: #4dff88; }
        .bot-button.start-btn:hover { background: rgba(77,255,136,0.25); box-shadow: 0 3px 12px rgba(77,255,136,0.3); }
        .bot-button.stop-btn { background: rgba(255,77,77,0.15); border-color: rgba(255,77,77,0.35); color: #ff6060; }
        .bot-button.stop-btn:hover { background: rgba(255,77,77,0.25); box-shadow: 0 3px 12px rgba(255,77,77,0.3); }
        .small-button.active { background: rgba(255,102,102,0.75); border-color: rgba(255,77,77,0.6); }
        .bot-button.cfg-btn { padding: 7px 10px; font-size: 14px; border-radius: 10px; }
        #settings-modal {
            position: fixed; top: 60px; left: 50%; transform: translateX(-50%);
            background: rgba(10,10,20,0.75); padding: 14px;
            border: 1px solid rgba(255,255,255,0.15); border-radius: 14px;
            color: #ffffff; font-family: 'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif;
            box-shadow: 0 8px 30px rgba(0,0,0,0.4); backdrop-filter: blur(14px);
            width: 310px; max-width: calc(100vw - 16px); pointer-events: auto;
        }
        .settings-title { font-size: 13px; font-weight: 700; color: #fff; margin-bottom: 10px; text-align: center; letter-spacing: .5px; }
        .settings-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
        .settings-label { margin: 0 0 4px; font-size: 11px; font-weight: 600; color: rgba(255,255,255,0.7); }
        .settings-input {
            width: 100%; padding: 7px 10px; background: rgba(255,255,255,0.06);
            border: 1px solid rgba(255,255,255,0.18); color: #fff; border-radius: 8px;
            font-size: 11px; transition: border-color 0.2s, box-shadow 0.2s; -webkit-appearance: none;
        }
        .settings-input:focus { border-color: rgba(77,200,255,0.5); box-shadow: 0 0 8px rgba(77,200,255,0.25); outline: none; }
        .keybind-section { margin-top: 10px; }
        .keybind-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 6px; }
        .keybind-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
        .keybind-label { color: rgba(255,255,255,0.75); font-size: 10px; flex-grow: 1; }
        .settings-key {
            padding: 4px 8px; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.2);
            color: #fff; border-radius: 6px; font-size: 10px; text-align: center; width: 32px;
        }
        .settings-save {
            background: linear-gradient(135deg, #ff4444, #cc2222); color: #fff; border: none; padding: 10px;
            cursor: pointer; border-radius: 8px; font-size: 12px; font-weight: 700; text-align: center;
            width: 100%; margin-top: 12px; transition: background 0.2s, transform 0.15s; display: block;
        }
        .settings-save:hover { background: linear-gradient(135deg, #ff6666, #dd3333); transform: scale(1.02); }
        .small-button.sez-emg-btn.active { background: rgba(255,170,0,0.8); border-color: rgba(255,190,60,0.8); }
        @media (max-width: 560px) {
            .sez-info-panel { top: 2px; padding: 5px 6px; gap: 3px; border-radius: 12px; }
            .sez-brand { font-size: 11px; }
            .bot-button { padding: 6px 10px; font-size: 10px; }
            .small-button { padding: 6px 8px; font-size: 9px; }
            .sez-sep { display: none; }
            .sez-stat { min-width: 42px; }
            #settings-modal { top: 4px; width: calc(100vw - 12px); max-height: 92vh; overflow-y: auto; }
            .settings-input, .settings-key { font-size: 16px; }
            .settings-key { width: 44px; }
        }
    `;

    const PANEL_HTML = `
        <div class="sez-info-panel" id="sez-panel">
            <div class="sez-status-wrap">
                <div class="sez-status-row">
                    <span class="sez-brand">SezBots</span>
                    <span class="status-indicator status-green" id="status-light"></span>
                    <span class="bot-text" id="status">Online</span>
                </div>
                <span id="stopwatch" class="stopwatch">00:00</span>
            </div>
            <div class="sez-sep"></div>
            <div class="sez-stat">
                <span class="sez-stat-label">Bots</span>
                <span class="sez-stat-value sez-botCount">${defaultBotCount}</span>
            </div>
            <div class="sez-sep"></div>
            <button type="button" class="bot-button start-btn sez-stfinish">▶ Start</button>
            <button type="button" class="bot-button stop-btn sez-stop" style="display:none">■ Stop</button>
            <div class="sez-sep"></div>
            <button type="button" class="small-button sez-ai-btn">AI OFF</button>
            <button type="button" class="small-button sez-vs-btn">VSH OFF</button>
            <button type="button" class="small-button sez-emg-btn">EMG OFF</button>
            <button type="button" class="small-button sez-split-btn">SPLIT</button>
            <button type="button" class="small-button sez-feed-btn">FEED</button>
            <button type="button" class="bot-button cfg-btn" title="Settings">⚙</button>
        </div>
    `;

    const SETTINGS_HTML = `
        <div class="settings-title">Settings</div>
        <div class="settings-grid">
            <div>
                <div class="settings-label">Bot Name</div>
                <input type="text" id="botName" class="settings-input" autocomplete="off" spellcheck="false">
            </div>
            <div>
                <div class="settings-label">Bot Amount (1-200)</div>
                <input type="number" id="sez-bot-qty" class="settings-input" min="1" max="200">
            </div>
        </div>
        <div class="keybind-section">
            <div class="settings-label">Keybinds</div>
            <div class="keybind-grid">
                <div class="keybind-row"><span class="keybind-label">Split</span><input type="text" class="settings-key" id="key-split" maxlength="1"></div>
                <div class="keybind-row"><span class="keybind-label">Feed</span><input type="text" class="settings-key" id="key-feed" maxlength="1"></div>
                <div class="keybind-row"><span class="keybind-label">AI Mode</span><input type="text" class="settings-key" id="key-mode" maxlength="1"></div>
                <div class="keybind-row"><span class="keybind-label">VShield</span><input type="text" class="settings-key" id="key-vshield" maxlength="1"></div>
                <div class="keybind-row"><span class="keybind-label">EMG Mode</span><input type="text" class="settings-key" id="key-emg" maxlength="1"></div>
            </div>
        </div>
        <div class="settings-label" style="margin-top:10px">Tip: keep the player name different from the bot name so EMG can find your cell.</div>
        <button type="button" class="settings-save">Save &amp; Close</button>
    `;

    const $ = (sel) => (uiRoot ? uiRoot.querySelector(sel) : null);

    function setText(el, text) {
        if (el && el.textContent !== text) el.textContent = text;
    }

    function pad2(n) { return String(n).padStart(2, "0"); }

    function render() {
        if (!uiRoot) return;
        const running = botConfig.startedBots;

        const startBtn = $(".sez-stfinish");
        const stopBtn = $(".sez-stop");
        if (startBtn) startBtn.style.display = running ? "none" : "inline-flex";
        if (stopBtn) stopBtn.style.display = running ? "inline-flex" : "none";

        let alive = 0, connected = 0, connecting = 0;
        for (const b of bots) {
            if (b.isAlive) alive++;
            if (b.connected) connected++;
            if (b.ws && b.ws.readyState === 0) connecting++;
        }
        setText($(".sez-botCount"), running ? `${alive}/${botConfig.botCount}` : String(botConfig.botCount));
        const stat = $(".sez-stat");
        if (stat) {
            const waiting = Math.max(0, bots.length - connected - connecting);
            const stormLeft = Math.max(0, stormGuard.cooldownUntil - Date.now());
            const tip = `alive ${alive} · connected ${connected} · connecting ${connecting} · waiting ${waiting}\ncloses ${JSON.stringify(diag.closes)}\nreset ${diag.resets} · op85 ${diag.op85} · deaths ${diag.deaths}\nrecycled ${JSON.stringify(diag.recycled)}\ncrash-guard ${stormLeft > 0 ? "active (" + Math.ceil(stormLeft / 1000) + "s)" : "idle"}`;
            if (stat.title !== tip) stat.title = tip;
        }

        let text, cls;
        if (notice && Date.now() < notice.until) { text = notice.text; cls = "status-stopped"; }
        else if (running) { text = "Running"; cls = "status-running"; }
        else if (hasRun) { text = "Stopped"; cls = "status-stopped"; }
        else { text = "Online"; cls = "status-green"; }
        setText($("#status"), text);
        const light = $("#status-light");
        if (light) {
            const want = "status-indicator " + cls;
            if (light.className !== want) light.className = want;
        }

        const sw = $("#stopwatch");
        if (sw) {
            sw.style.display = running ? "block" : "none";
            if (running && startTime) {
                const e = Date.now() - startTime;
                setText(sw, `${pad2(Math.floor(e / 60000))}:${pad2(Math.floor((e % 60000) / 1000))}`);
            } else {
                setText(sw, "00:00");
            }
        }

        const ai = $(".sez-ai-btn");
        if (ai) { setText(ai, `AI ${botConfig.botAi ? "ON" : "OFF"}`); ai.classList.toggle("active", botConfig.botAi); }
        const vs = $(".sez-vs-btn");
        if (vs) { setText(vs, `VSH ${botConfig.vShield ? "ON" : "OFF"}`); vs.classList.toggle("active", botConfig.vShield); }
        const emg = $(".sez-emg-btn");
        if (emg) { setText(emg, `EMG ${botConfig.emgMode ? "ON" : "OFF"}`); emg.classList.toggle("active", botConfig.emgMode); }
    }

    function buildUI() {
        const host = document.createElement("div");
        host.id = panelId;
        host.style.cssText = "all:initial;position:fixed;top:0;left:0;width:0;height:0;overflow:visible;" +
            "z-index:2147483647;pointer-events:none;display:block;";
        const root = host.attachShadow({ mode: "open" });
        root.innerHTML = `<style>${CSS}</style>${PANEL_HTML}`;

        const on = (sel, type, fn) => {
            const el = root.querySelector(sel);
            if (el) el.addEventListener(type, fn);
        };
        on(".sez-stfinish", "click", () => startBots("start"));
        on(".sez-stop", "click", () => startBots("stop"));
        on(".sez-ai-btn", "click", toggleAI);
        on(".sez-vs-btn", "click", toggleVShield);
        on(".sez-emg-btn", "click", toggleEMG);
        on(".sez-split-btn", "click", () => {
            bots.forEach((b) => { try { b.split(); } catch (e) {} });
        });
        on(".sez-feed-btn", "click", () => {
            bots.forEach((b) => { try { b.eject(); } catch (e) {} });
        });
        on(".cfg-btn", "click", toggleSettings);

        root.querySelectorAll("button").forEach((b) => {
            b.tabIndex = -1;
            b.addEventListener("mousedown", (e) => e.preventDefault());
        });
        ["mousedown", "mouseup", "dblclick", "contextmenu", "wheel"].forEach((t) => {
            root.addEventListener(t, (e) => e.stopPropagation());
        });

        uiHost = host;
        uiRoot = root;
        document.documentElement.appendChild(host);
    }

    function openSettings() {
        if (!uiRoot || $("#settings-modal")) return;
        const modal = document.createElement("div");
        modal.id = "settings-modal";
        modal.innerHTML = SETTINGS_HTML;
        uiRoot.appendChild(modal);

        $("#botName").value = storage.get("sez-bot-tag") || "SezBots";
        $("#sez-bot-qty").value = String(botConfig.botCount);
        $("#key-split").value = botConfig.keybinds.splitKey;
        $("#key-feed").value = botConfig.keybinds.feedKey;
        $("#key-mode").value = botConfig.keybinds.modeKey;
        $("#key-vshield").value = botConfig.keybinds.vShieldKey;
        $("#key-emg").value = botConfig.keybinds.emgKey;

        ["keydown", "keyup", "keypress"].forEach((t) => modal.addEventListener(t, (e) => e.stopPropagation()));
        const save = modal.querySelector(".settings-save");
        save.tabIndex = -1;
        save.addEventListener("click", toggleSettings);
    }

    function saveSettings() {
        const nameEl = $("#botName");
        const amountEl = $("#sez-bot-qty");
        if (!nameEl || !amountEl) return;

        const botName = nameEl.value.trim() || "SezBots";
        let amount = parseInt(amountEl.value);
        if (isNaN(amount) || amount < 1) amount = defaultBotCount;
        if (amount > 200) amount = 200;
        storage.set("sez-bot-tag", botName);
        storage.set("sez-bot-qty", String(amount));
        botConfig.botCount = amount;
        bots.forEach((b) => { b.name = botName; });

        const key = (id, fallback) => {
            const el = $(id);
            return (el && el.value.trim().toUpperCase()) || fallback;
        };
        botConfig.keybinds.splitKey = key("#key-split", "X");
        botConfig.keybinds.feedKey = key("#key-feed", "C");
        botConfig.keybinds.modeKey = key("#key-mode", "F");
        botConfig.keybinds.vShieldKey = key("#key-vshield", "V");
        botConfig.keybinds.emgKey = key("#key-emg", "E");
        storage.set("sez-keybinds", JSON.stringify(botConfig.keybinds));

        updateBotCount();
        render();
    }

    function toggleSettings() {
        const modal = $("#settings-modal");
        if (modal) {
            saveSettings();
            modal.remove();
        } else {
            openSettings();
        }
    }

    function loadKeybinds() {
        const saved = storage.get("sez-keybinds");
        if (!saved) return;
        try {
            const p = JSON.parse(saved);
            const k = botConfig.keybinds;
            k.modeKey = p.modeKey || k.modeKey;
            k.feedKey = p.feedKey || k.feedKey;
            k.splitKey = p.splitKey || k.splitKey;
            k.vShieldKey = p.vShieldKey || k.vShieldKey;
            k.emgKey = p.emgKey || k.emgKey;
        } catch (e) {}
    }

    function isTyping(event) {
        const path = typeof event.composedPath === "function" ? event.composedPath() : [];
        const t = path[0] || event.target;
        if (!t || !t.tagName) return false;
        const tag = t.tagName;
        return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || t.isContentEditable === true;
    }

    function matchKey(event, bind) {
        if (!bind) return false;
        const b = bind.toUpperCase();
        if (event.key && event.key.length === 1 && event.key.toUpperCase() === b) return true;
        return event.code === "Key" + b || event.code === "Digit" + b;
    }

    function onKeyDown(event) {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        if (isTyping(event)) return;
        const kb = botConfig.keybinds;

        if (matchKey(event, kb.modeKey)) {
            event.preventDefault();
            if (!event.repeat) toggleAI();
        } else if (matchKey(event, kb.feedKey)) {
            event.preventDefault();
            if (bots.length > 0 && !botConfig.botAi) bots.forEach((b) => { try { b.eject(); } catch (e) {} });
        } else if (matchKey(event, kb.splitKey)) {
            event.preventDefault();
            if (bots.length > 0 && !botConfig.botAi) bots.forEach((b) => { try { b.split(); } catch (e) {} });
        } else if (matchKey(event, kb.vShieldKey)) {
            event.preventDefault();
            if (!event.repeat) toggleVShield();
        } else if (matchKey(event, kb.emgKey)) {
            event.preventDefault();
            if (!event.repeat) toggleEMG();
        }
    }

    function onMouseMove(event) {
        try {
            if (window.__sezBots && window.__sezBots.setMouse) window.__sezBots.setMouse(event.clientX, event.clientY);
        } catch (e) {}
    }

    let boundListeners = [];

    function attachGlobalListeners() {
        boundListeners.forEach(([target, type, fn, opts]) => {
            try { target.removeEventListener(type, fn, opts); } catch (e) {}
        });
        boundListeners = [];
        const add = (target, type, fn, opts) => {
            target.addEventListener(type, fn, opts);
            boundListeners.push([target, type, fn, opts]);
        };
        add(window, "keydown", onKeyDown, true);
        add(window, "mousemove", onMouseMove, true);
    }

    function hookWebSocket() {
        const blocked = ["delt.io", "ixagar", "glitch", "socket.io", "firebase", "agartool.io", "herokuapp", "localhost"];
        const isBlocked = (url) => blocked.some((d) => url.includes(d));
        const page = (typeof unsafeWindow !== "undefined" && unsafeWindow) ? unsafeWindow : window;
        const NativeWebSocket = page.WebSocket;
        if (!NativeWebSocket) return;
        const proto = NativeWebSocket.prototype;
        const original = proto.send;
        const tracked = new WeakMap();
        const crypto = Bot.prototype;

        const bytesOf = (data) => {
            if (isArrayBuffer(data)) return new Uint8Array(data.slice(0));
            if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
            return null;
        };

        const watchSocket = (ws) => {
            let st = tracked.get(ws);
            if (st) return st;
            st = { ready: false, key: 0, decKey: 0 };
            tracked.set(ws, st);
            try {
                ws.addEventListener("message", (e) => {
                    if (ws.__sez) return;
                    const d = e.data;
                    if (!isArrayBuffer(d) || d.byteLength < 1) return;

                    if (!st.ready) {
                        if (d.byteLength < 6) return;
                        const dv = new DataView(d);
                        if (dv.getUint8(0) !== 241) return;
                        const m = SERVER_RE.exec(ws.url);
                        if (!m) return;
                        let ver = "";
                        for (let i = 5; i < d.byteLength; i++) {
                            const c = dv.getUint8(i);
                            if (c === 0) break;
                            ver += String.fromCharCode(c);
                        }
                        st.decKey = dv.getUint32(1, true);
                        st.key = crypto.murmur2(m[1] + ver, 255);
                        st.ready = true;
                        return;
                    }

                    try {
                        let data = d;
                        if (st.decKey) data = crypto.xorBuffer(d.slice(0), st.decKey ^ botConfig.clientVersion);
                        if (!isArrayBuffer(data) || data.byteLength < 5) return;
                        const dv = new DataView(data);
                        if (dv.getUint8(0) === 32) {
                            const id = dv.getUint32(1, true);
                            if (id) botConfig.playerCellIds.add(id);
                        }
                    } catch (err) {}
                }, true);
            } catch (e) {}
            return st;
        };

        const readHandshake = (data) => {
            try {
                let dv = null;
                if (isArrayBuffer(data)) dv = new DataView(data);
                else if (ArrayBuffer.isView(data)) dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
                if (!dv || dv.byteLength !== 5) return;
                const op = dv.getUint8(0);
                const val = dv.getUint32(1, true);
                if (op === 254 && val > 0 && val < 1000) {
                    botConfig.protocolVersion = val;
                    storage.set("sez-protocol-version", String(val));
                } else if (op === 255 && val > 1000) {
                    botConfig.clientVersion = val;
                    storage.set("sez-client-version", String(val));
                }
            } catch (e) {}
        };

        const readClientPacket = (st, data) => {
            try {
                const bytes = bytesOf(data);
                if (!bytes || bytes.byteLength < 1) return;

                if (bytes.byteLength === 5 && (bytes[0] === 254 || bytes[0] === 255)) {
                    readHandshake(data);
                    return;
                }
                if (!st.ready) return;

                const plain = crypto.xorBuffer(bytes.buffer, st.key);
                st.key = crypto.rotateKey(st.key);
                if (plain.byteLength < 1) return;
                const dv = new DataView(plain);
                const op = dv.getUint8(0);

                if (op === 0) {
                    const nameBytes = [];
                    for (let i = 1; i < plain.byteLength; i++) {
                        const c = dv.getUint8(i);
                        if (c === 0) break;
                        nameBytes.push(c);
                    }
                    if (nameBytes.length) {
                        try {
                            botConfig.playerName = new TextDecoder("utf-8").decode(new Uint8Array(nameBytes));
                        } catch (e) {
                            botConfig.playerName = String.fromCharCode.apply(null, nameBytes);
                        }
                    }
                    return;
                }

                if (plain.byteLength !== 13) return;
                if (op !== 16 || dv.getUint32(9, true) !== st.decKey) return;
                const x = dv.getInt32(1, true);
                const y = dv.getInt32(5, true);
                if (Math.abs(x) > 1000000 || Math.abs(y) > 1000000) return;
                clientTarget.x = x;
                clientTarget.y = y;
                clientTarget.at = Date.now();
            } catch (e) {}
        };

        if (!proto.__sezAddHooked) {
            const nativeAddEventListener = proto.addEventListener;
            proto.addEventListener = function (type, listener, options) {
                if (type === "message") {
                    try { watchSocket(this); } catch (e) {}
                }
                return nativeAddEventListener.call(this, type, listener, options);
            };
            proto.__sezAddHooked = true;
        }

        proto.send = function (data) {
            if (!this.__sez) {
                try {
                    const url = this.url;
                    if (url && !isBlocked(url) && /agar/i.test(url)) {
                        botConfig.agarServer = url;
                        const st = watchSocket(this);
                        readClientPacket(st, data);
                    }
                } catch (e) {}
            }
            return original.apply(this, arguments);
        };

        try {
            const WrappedWebSocket = function (url, protocols) {
                const ws = protocols === undefined
                    ? new NativeWebSocket(url)
                    : new NativeWebSocket(url, protocols);
                try { watchSocket(ws); } catch (e) {}
                return ws;
            };
            WrappedWebSocket.prototype = proto;
            for (const key of ["CONNECTING", "OPEN", "CLOSING", "CLOSED"]) {
                try { WrappedWebSocket[key] = NativeWebSocket[key]; } catch (e) {}
            }
            page.WebSocket = WrappedWebSocket;
        } catch (e) {}
    }

    let domObserver = null;
    let observedRoot = null;

    function observeDom() {
        const root = document.documentElement;
        if (!domObserver) domObserver = new MutationObserver(scheduleEnsure);
        if (observedRoot === root) return;
        domObserver.disconnect();
        observedRoot = root;
        domObserver.observe(document, { childList: true });
        if (root) domObserver.observe(root, { childList: true });
    }

    function ensureUI() {
        observeDom();
        if (document.readyState === "loading" || !document.documentElement || !document.body) return;
        if (uiHost && uiHost.isConnected) return;
        buildUI();
        attachGlobalListeners();
        render();
    }

    let ensureScheduled = false;
    function scheduleEnsure() {
        if (ensureScheduled) return;
        ensureScheduled = true;
        setTimeout(() => { ensureScheduled = false; ensureUI(); }, 120);
    }

    window._sezStart = startBots;
    window._sezAI = toggleAI;
    window._sezVS = toggleVShield;
    window._sezEMG = toggleEMG;
    window._sezCfg = toggleSettings;
    window.__sezBotsApi = {
        Bot,
        Entity,
        botConfig,
        clientTarget,
        hookWebSocket,
        toggleAI,
        toggleVShield,
        toggleEMG,
        applyFollowMode
    };

    const sezTestPage = /[?&]seztest=1/.test(location.search);
    if (!window.__SEZ_TEST__ && (/agar\.io/.test(location.hostname) || sezTestPage)) {
        loadKeybinds();
        hookWebSocket();
        installMouseTracker();
        setInterval(updateMouseWorld, isMobileDevice ? 100 : 50);
        setInterval(render, 500);
        setInterval(ensureUI, 2000);
        ensureUI();
    }
})();
