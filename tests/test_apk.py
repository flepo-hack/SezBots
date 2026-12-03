#!/usr/bin/env python3
"""Integrity and behavior checks for the committed SezBots.apk."""

import hashlib
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APK = ROOT / "SezBots.apk"
README = ROOT / "README.md"

checks = 0
failures = []


def check(name, cond, detail=""):
    global checks
    checks += 1
    if not cond:
        failures.append(f"{name}{(': ' + detail) if detail else ''}")


def run(cmd, check_rc=False):
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    if check_rc and proc.returncode != 0:
        raise RuntimeError(f"{cmd} failed: {proc.stdout}")
    return proc.stdout


def main():
    check("APK exists", APK.exists())
    if not APK.exists():
        return report()

    data = APK.read_bytes()
    sha = hashlib.sha256(data).hexdigest()
    check("README SHA matches APK", sha in README.read_text(), sha)

    with zipfile.ZipFile(APK) as z:
        names = set(z.namelist())
        for name in ("classes.dex", "classes2.dex", "AndroidManifest.xml", "resources.arsc"):
            check(f"contains {name}", name in names)
        dex1 = z.read("classes.dex")
        dex2 = z.read("classes2.dex")
        check("overlay class in classes2.dex", b"Lcom/sezbots/app/SezOverlay;" in dex2)
        check("overlay referenced from classes.dex", b"Lcom/sezbots/app/SezOverlay;" in dex1)
        check("new package in dex", b"com/sezbots/app" in dex1)
        check("old package removed", b"com/partybot/app" not in dex1 and b"com/partybot/app" not in dex2)
        for text in ("Party code", "Target name", "Connect", "Disconnect", "Add 80",
                     "EMG RUSH", "Dodge + respawn + rush", "MASS BOOST: AUTO (3x)",
                     "Luonti on jo käynnissä...", "Valmis: ", "menu_x", "recent_codes",
                     "createGuestBotsAsync", "connectAndTrackAll",
                     "Party: ", "Target: "):
            check(f"overlay contains {text}", text.encode() in dex2)

    try:
        import logging
        from androguard.core.dex import DEX

        logging.disable(logging.CRITICAL)
        d2 = DEX(dex2)
        sez = None
        companion_ref = False
        instance_ref = False
        for c in d2.get_classes():
            if c.get_name() == "Lcom/sezbots/app/SezOverlay;":
                sez = c
            if "SezOverlay" in c.get_name():
                for m in c.get_methods():
                    for ins in m.get_instructions():
                        out = ins.get_output()
                        if "BotForegroundService;->Companion" in out:
                            companion_ref = True
                        if "BotForegroundService;->INSTANCE" in out:
                            instance_ref = True
        methods = {m.get_name() for m in sez.get_methods()} if sez else set()
        check("overlay class present", sez is not None)
        check("overlay showMenu", "showMenu" in methods)
        check("overlay attach", "attach" in methods)
        check("overlay recent", "recent" in methods)
        check("overlay saveRecent", "saveRecent" in methods)
        check("overlay persistInputs", "persistInputs" in methods)
        check("overlay summaryText", "summaryText" in methods)
        check("overlay uses BotForegroundService.Companion", companion_ref)
        check("overlay avoids BotForegroundService.INSTANCE", not instance_ref)

        d1 = DEX(dex1)
        engine = next(
            (c for c in d1.get_classes() if c.get_name() == "Lcom/sezbots/app/engine/NioBotEngine;"),
            None,
        )
        emethods = {m.get_name() for m in engine.get_methods()} if engine else set()
        check("engine periodic boost field", b"lastMassBoostCheckMs" in dex1)
        check("engine maybeRefill", "maybeRefill" in emethods)
        check("engine isAnyActive", "isAnyActive" in emethods)
        check("engine mass boost method", "buyMassBoost24hForEligible" in emethods)

        def method_ops(name):
            m = next((m for m in engine.get_methods() if m.get_name() == name), None)
            return [ins.get_output() for ins in m.get_instructions()] if m else []

        create_ops = method_ops("createGuestBotsAsync")
        check("engine create cap 80", any(", 80" in o for o in create_ops))
        check("engine auto mass boost on connect",
              any("buyMassBoost24hForEligible" in o for o in method_ops("connectAndTrackAll")))
        boost_ops = method_ops("buyMassBoost24hForEligible")
        check("engine boost queues all bots",
              any("setPendingBuyMassBoost" in o for o in boost_ops))
        check("engine boost no coin gate",
              not any("canBuyMassBoost24h" in o for o in boost_ops)
              and not any("getMassBoost24hOwned" in o for o in boost_ops)
              and not any("getMassBoost24hUntilSec" in o for o in boost_ops))
        boost_method = next((m for m in engine.get_methods()
                             if m.get_name() == "buyMassBoost24hForEligible"), None)
        boost_code = boost_method.get_code() if boost_method else None
        check("engine mass boost has spare wide registers",
              boost_code is not None and boost_code.get_registers_size() >= 10)
        check("engine fixed create pool",
              any("newFixedThreadPool" in ins.get_output()
                  for m in engine.get_methods() for ins in m.get_instructions()))
        refill_ops = method_ops("maybeRefill")
        refill_method = next((m for m in engine.get_methods()
                              if m.get_name() == "maybeRefill"), None)
        check("engine refill cap 80", any(", 80" in o for o in refill_ops))
        check("engine refill batch 5", any(", 5" in o for o in refill_ops))
        check("engine refill only when idle",
              refill_method is not None and any(
                  i.get_name() == "if-nez" for i in refill_method.get_instructions()))
        check("engine periodic mass boost 30s", any(", 30000" in o for o in refill_ops))
        check("engine periodic mass boost call",
              any("buyMassBoost24hForEligible" in o for o in refill_ops))
        lambda_ops = method_ops("createGuestBotsAsync$lambda$30")
        check("engine lambda cap 80", any(", 80" in o for o in lambda_ops))
        check("engine lambda batch 5", any(", 5" in o for o in lambda_ops))
        check("engine fast fixed delay 500", any(", 500" in o for o in lambda_ops))
        check("engine fast fixed delay 900", any(", 900" in o for o in lambda_ops))
        check("engine no slow 3200 delay", not any(", 3200" in o for o in lambda_ops))
        check("engine mass boost does not force connect",
              not any("requestConnectLobbyOnly" in o for o in boost_ops))
        session = next(
            (c for c in d1.get_classes() if c.get_name() == "Lcom/sezbots/app/engine/NioBotEngine$BotSession;"),
            None,
        )
        flush = next(
            (m for m in session.get_methods() if m.get_name() == "flushPendingBuy"),
            None,
        ) if session else None
        flush_ops = [ins.get_output() for ins in flush.get_instructions()] if flush else []
        check("engine boost always activates",
              any("buildActivateBoost" in o for o in flush_ops))
        check("engine boost no purchase",
              not any("buildSoftPurchase" in o for o in flush_ops)
              and not any("canBuyMassBoost24h" in o for o in flush_ops))
        record = next(
            (c for c in d1.get_classes() if c.get_name() == "Lcom/sezbots/app/engine/SavedBotRecord;"),
            None,
        )

        def record_ops(name):
            m = next((m for m in record.get_methods() if m.get_name() == name), None) if record else None
            return [ins.get_output() for ins in m.get_instructions()] if m else []

        check("engine boost owned forced",
              any(", 1" in o for o in record_ops("getMassBoost24hOwned")))
        check("engine boost active forced",
              any(", 1" in o for o in record_ops("hasMassBoost24h")))
        check("engine boost until max",
              any("9223372036854775807" in o for o in record_ops("getMassBoost24hUntilSec")))
        check("engine boost buy disabled",
              any(", 0" in o for o in record_ops("canBuyMassBoost24h")))
        profile = next(
            (c for c in d1.get_classes() if c.get_name() == "Lcom/sezbots/app/protocol/UserProfile;"),
            None,
        )

        def profile_ops(name):
            m = next((m for m in profile.get_methods() if m.get_name() == name), None) if profile else None
            return [ins.get_output() for ins in m.get_instructions()] if m else []

        check("profile boost owned forced",
              any(", 1" in o for o in profile_ops("getMassBoost24hOwned")))
        check("profile boost secs max",
              any("2147483647" in o for o in profile_ops("getMassBoost24hSecs")))
        session_methods = {m.get_name() for m in session.get_methods()} if session else set()
        check("engine massCells field", b"massCells" in dex1)
        check("engine pickEatTarget", "pickEatTarget" in session_methods)
        eat = next((m for m in session.get_methods() if m.get_name() == "pickEatTarget"), None) if session else None
        eat_ops = [ins.get_output() for ins in eat.get_instructions()] if eat else []
        check("engine eat threat-aware", any("1065688760" in o for o in eat_ops)
              and any("1132068864" in o for o in eat_ops))
        ingest = next((m for m in session.get_methods() if m.get_name() == "ingestWorld"), None) if session else None
        ingest_ops = [ins.get_output() for ins in ingest.get_instructions()] if ingest else []
        check("engine mass type 2 parsed", any("massCells" in o for o in ingest_ops))
        tick = next((m for m in session.get_methods() if m.get_name() == "onTick"), None) if session else None
        tick_ops = [ins.get_output() for ins in tick.get_instructions()] if tick else []
        check("engine eat target wired", any("pickEatTarget" in o for o in tick_ops))
        steering = next(
            (m for m in session.get_methods() if m.get_name() == "computeSteering"),
            None,
        ) if session else None
        ops = [ins.get_output() for ins in steering.get_instructions()] if steering else []

        def has_literal(bits):
            return any(str(bits) in o for o in ops)

        check("dodge virus size 98", has_literal(1120141312))     # 0x42c40000
        check("dodge virus threshold 133", has_literal(1124401152))  # 0x43050000
        check("dodge range 320", has_literal(4644337115725824000))   # 0x4074000000000000
        check("dodge threshold 1.04", has_literal(1065688760))    # 0x3f851eb8
    except ImportError:
        print("SKIP androguard")

    aapt = shutil.which("aapt")
    if aapt:
        out = run([aapt, "dump", "badging", str(APK)])
        check("package com.sezbots.app", "package: name='com.sezbots.app'" in out)
        check("label SezBots", "application-label:'SezBots'" in out)
        check("version 6.0.0", "versionName='6.0.0'" in out)
        check("overlay permission", "android.permission.SYSTEM_ALERT_WINDOW" in out)
    else:
        print("SKIP aapt")

    apksigner = shutil.which("apksigner")
    if apksigner:
        out = run([apksigner, "verify", "--verbose", str(APK)])
        check("apksigner verifies", "Verifies" in out)
        check("v2 signature", "APK Signature Scheme v2): true" in out)
        check("v3 signature", "APK Signature Scheme v3): true" in out)
    else:
        print("SKIP apksigner")

    zipalign = shutil.which("zipalign")
    if zipalign:
        out = run([zipalign, "-c", "-v", "4", str(APK)])
        check("zipalign", "Verification successful" in out)
    else:
        print("SKIP zipalign")

    jadx = shutil.which("jadx")
    if not jadx and Path("/tmp/jadx-1.5.7/bin/jadx").exists():
        jadx = "/tmp/jadx-1.5.7/bin/jadx"
    if jadx:
        tmp = tempfile.mkdtemp(prefix="sezjadx-")
        try:
            run([jadx, "-d", tmp, "--no-res", str(APK)])
            base = Path(tmp) / "sources/com/sezbots/app"
            overlay = (base / "SezOverlay.java").read_text()
            engine = (base / "engine/NioBotEngine.java").read_text()
            unlock = (base / "monetization/UnlockManager.java").read_text()
            main_activity = (base / "ui/MainActivity.java").read_text()
            check("overlay uses PopupWindow", "PopupWindow" in overlay)
            check("overlay remembers recent names", "recentNames" in overlay and "saveRecentName" in overlay)
            check("overlay has crash guard", "showMenu failed" in overlay)
            check("engine has maybeRefill", "maybeRefill" in engine)
            check("45 cap", "size >= 45" in engine)
            check("refill only while active", "isAnyActive" in engine)
            check("create clamp", "45 - this.bots.size()" in engine)
            check("unlimited credits", "new EntitlementState(9999" in unlock)
            check("overlay hooked to activity", "SezOverlay.show" in main_activity)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
    else:
        print("SKIP jadx")

    return report()


def report():
    if failures:
        print(f"FAIL: {len(failures)}/{checks}")
        for f in failures:
            print(" -", f)
        raise SystemExit(1)
    print(f"OK: {checks} APK checks passed")


if __name__ == "__main__":
    main()
