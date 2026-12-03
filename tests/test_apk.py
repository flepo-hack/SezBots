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
        check("overlay no longer uses INSTANCE", b"INSTANCE" not in dex2)
        check("overlay has Companion field", b"Companion" in dex2)

    try:
        import logging
        from androguard.core.dex import DEX

        logging.disable(logging.CRITICAL)
        d2 = DEX(dex2)
        sez = None
        companion_ref = False
        for c in d2.get_classes():
            if c.get_name() == "Lcom/sezbots/app/SezOverlay;":
                sez = c
            if "SezOverlay" in c.get_name():
                for m in c.get_methods():
                    for ins in m.get_instructions():
                        if "BotForegroundService;->Companion" in ins.get_output():
                            companion_ref = True
        methods = {m.get_name() for m in sez.get_methods()} if sez else set()
        check("overlay class present", sez is not None)
        check("overlay showPopup", "showPopup" in methods)
        check("overlay recentNames", "recentNames" in methods)
        check("overlay uses BotForegroundService.Companion", companion_ref)

        d1 = DEX(dex1)
        engine = next(
            (c for c in d1.get_classes() if c.get_name() == "Lcom/sezbots/app/engine/NioBotEngine;"),
            None,
        )
        emethods = {m.get_name() for m in engine.get_methods()} if engine else set()
        check("engine maybeRefill", "maybeRefill" in emethods)
        check("engine isAnyActive", "isAnyActive" in emethods)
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
