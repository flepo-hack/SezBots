# SezBots - project memory

## What this repo is
Android Firefox + Violentmonkey userscript for agar.io, ported from `Ni.zip`'s
ScarzBots Chrome MV3 extension. Main deliverable: `SezBots.user.js` (single
file, `@grant none`, `@inject-into page`, `@run-at document-start`). `Ni.zip`
is the original reference.

## Ni.zip contents
- `Ext/manifest.json`: MV3 "ScarzBots 2.1.0"; content bridge + MAIN-world
  `inject-delta.js` + `scarzbots.js`.
- `Ext/content.js`: window.postMessage bridge to the service worker fetch.
- `Ext/js/back.js`: service worker; allowlist `deltav4.gitlab.io`,
  `pastebin.com`.
- `Ext/js/inject-delta.js`: Delta v9.1 loader; origin-spoofs and
  `document.write`s remote HTML; `initRecovery()` executes pastebin code with
  `new Function` (RCE).
- `Ext/js/scarzbots.js`: self-contained agar.io multi-bot (WebSocket protocol,
  150 bots, AI/follow/VShield, shadow-DOM panel). Does not depend on Delta.
- Delta loader dropped for the port: Chrome-only and unsafe remote code. The
  bot works directly with agar.io's own client.

## Port / changes
- Single userscript, no `chrome.*`, no `GM_xmlhttpRequest`.
- WebSocket constructor wrapper + `addEventListener` fallback so the 241
  handshake is caught before the first send; runs in page context.
- Captures player name from spawn opcode 0 and player cell IDs from incoming
  opcode 32; `scan()` uses IDs first, name second.
- EMG mode: bots rush to player, sidestep bigger players, avoid viruses only
  when `maxCell^2/100 >= 132`, no food pickup. If a bot is bigger than the
  player, it holds at a standoff so it cannot eat the player.
- Normal AI/follow: opportunistic food only when the nearest pellet is within
  `max(60, size*1.1)` and roughly in front; no food detour while fleeing/EMG.
- Mobile UI: shadow-DOM panel, touch-friendly buttons, EMG/SPLIT/FEED, media
  query <=560px, touch/pointer tracking. Settings include an EMG keybind.
- Branding/storage: SezBots, `sez-*` keys.
- Performance: adaptive 50/150 bots, 50/40 ms move loop, 1.5/1 s pellet cache,
  squared-distance scan, reused tick objects, throttled mobile mouse tracker.

## Verification
- `node --check SezBots.user.js`
- `node tests/sezbot_logic.test.js` (14 checks)
- `node tests/sezbot_ws.test.js` (handshake/spawn/ID/key rotation/move)
- Browser UI smoke test via `?seztest=1` on a local page: PASS.

## Gotchas
- `@grant none` + `@inject-into page` is required for the WebSocket hook on
  Firefox Android; if Violentmonkey sandboxes the script, the page WebSocket
  is not hooked.
- Keep the player name different from the bot name; cell-ID capture is the
  fallback.
- `SERVER_RE` expects `wss://host/path/id` (no port). Update it if agar.io
  changes URL shape.
- Cross-realm ArrayBuffer checks use the `isArrayBuffer` helper.

## SezBots.apk (Android)
- `guest-bots.apk` = Party Companion 1.0.3 (`com.partybot.app`), an agar.io
  mobile bot client using `mobile-live-v26.agario.miniclippt.com:9000`,
  client 26.6.0 / protocol 530 / build 942 / platform 3.
- `NioBotEngine` guest-logins, saves tokens, joins a party code, follows a
  target name, optionally dodges bigger cells. Original has no feed/split.
- Monetization: 5 starter bot credits + 30-min pass, quiz (`questions.json`,
  364 questions) adds credits/pass; analytics/config worker
  `party-companion-worker.amathing.workers.dev`.
- Patched `SezBots.apk`: package `com.sezbots.app`, label SezBots, unlimited
  credits/pass, no quiz/analytics/update, dodge+respawn defaults on, stronger
  dodge, auto-feed target (<=140 px, max cell >=35, every 250 ms), max 45 saved
  bots with one-at-a-time active-only auto-refill, floating SEZ overlay
  (PopupWindow, EMG/disconnect/target name, recent-name memory) via
  `classes2.dex` + SYSTEM_ALERT_WINDOW, versionName 6.0.0.
- Overlay must use `BotForegroundService.Companion`, not `.INSTANCE`
  (Kotlin companion field); `.INSTANCE` caused `NoSuchFieldError`.
- Overlay v6 is draggable (button + panel), opaque, scrolls (340 dp), has
  party+target inputs, live summary, IME Next/Done, persists on Close,
  Connect/Disconnect/Add 45/EMG/Close, recent values. Source in
  `android/src/com/sezbots/app/SezOverlay.java`.
- Dodge lives in `NioBotEngine$BotSession.computeSteering`; jadx fails on it,
  use baksmali. Current: 1.04 threshold, 320 range, 2.8 size, virus 98..102
  when max size > 133.
- Max 80 bots; creation must stay single-threaded (parallel guest-token
  creation rate-limits and bots never appear). Add 80 calls createGuestBotsAsync(80).
  Creation delay is fixed 0.5-0.9 s per bot (no count-based slowdown).
  maybeRefill also calls buyMassBoost24hForEligible() every 30 s via
  lastMassBoostCheckMs. Mass boost is forced always-on/max: no coin/purchase
  logic; getters forced (SavedBotRecord AND UserProfile), flushPendingBuy
  always sends buildActivateBoost on each guest BotSession. BotSession.massCells
  stores type-2 ejected mass; pickEatTarget() diverts to nearest edible mass
  within 400 units, but only if no >1.04x threat is within 250 units.
  Creation is 1 bot per 1.1 s, cap 50. When bots <=20, refill batch uses
  0.9 s; otherwise refill 1 bot at 1.1 s. pickPreyTarget() steers toward
  nearby cells <=0.8x my min within 160 units. v22 adds safe target hold,
  half-bot guard, virus feeding and split assist.
  v14-v15 crashed on launch; v16 rolled back to v13. v17 rolls back further
  to the v12 engine (no massCells/pickEatTarget) because Add 80 crashed;
  keeps 5-bot burst, refill=5, forced UserProfile boost, creatingFlag guard.
  Mass boost only queues pending; never call requestConnectLobbyOnly from it.
  maybeRefill must use if-nez on creatingFlag (refill only when idle).
- Smali p0 is the LAST register. v7 crash: `.registers 8` meant p0=v7, and a
  wide `move-result-wide v6` clobbered `this`. Fix: `.registers 10`, wide v7/v8.
- Signing key now committed at `signing/sezbots.keystore` (see
  `signing/README.md`). Old key was lost with /tmp; v4 needs one uninstall.
- Built by patching smali -> assemble classes.dex -> replace in original zip
  -> patch binary manifest string pool -> zipalign -> apksigner v2/v3.
  apktool resource rebuild fails with the old Debian framework; avoid it.
- SHA-256: `1337d1a5b8b36fc07398eb649158da46025173fa50e06afd124c2007be8cc42e`.
