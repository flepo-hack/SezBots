package com.sezbots.app.engine;
import java.util.Set;
import kotlin.Unit;
import kotlin.jvm.functions.Function0;
import kotlin.jvm.functions.Function3;
public final class NioBotEngine {
    public final AppPrefs getPrefs() { return null; }
    public final void setDodgeEnabled(boolean b) {}
    public final void setRespawnIfFar(Boolean b, Float f) {}
    public final void disconnectAll(Set<String> ids) {}
    public final void connectAndTrackAll(String code, String target, Set<String> ids) {}
    public final void saveLastInputs(String code, String target) {}
    public final boolean isAnyActive() { return false; }
    public final void createGuestBotsAsync(int count, Function0<Unit> onOne, Function3<? super Integer, ? super Integer, ? super String, Unit> onFinished) {}

    public final int buyMassBoost24hForEligible() { return 0; }
}
