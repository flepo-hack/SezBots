package com.sezbots.app;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.util.Log;
import android.view.ContextThemeWrapper;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.ArrayAdapter;
import android.widget.AutoCompleteTextView;
import android.widget.LinearLayout;
import android.widget.PopupWindow;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import com.sezbots.app.engine.AppPrefs;
import com.sezbots.app.engine.BotForegroundService;
import com.sezbots.app.engine.NioBotEngine;

import java.util.LinkedHashSet;
import java.util.Locale;

import kotlin.Unit;
import kotlin.jvm.functions.Function0;
import kotlin.jvm.functions.Function3;

public final class SezOverlay {
    private static final String TAG = "SezOverlay";
    private static final String PREFS = "sez_overlay";
    private static SezOverlay instance;

    private final Context context;
    private final WindowManager wm;
    private View button;
    private WindowManager.LayoutParams buttonParams;
    private PopupWindow menuPopup;
    private int menuX;
    private int menuY;

    private SezOverlay(Context ctx) {
        context = ctx.getApplicationContext();
        wm = (WindowManager) context.getSystemService(Context.WINDOW_SERVICE);
    }

    public static void show(Context ctx) {
        try {
            if (instance == null) {
                instance = new SezOverlay(ctx);
            }
            instance.attach();
        } catch (Throwable t) {
            Log.e(TAG, "show failed", t);
        }
    }

    private void attach() {
        try {
            if (button != null || wm == null) {
                return;
            }
            if (Build.VERSION.SDK_INT >= 23 && !Settings.canDrawOverlays(context)) {
                try {
                    Intent intent = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                            Uri.parse("package:" + context.getPackageName()));
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    context.startActivity(intent);
                } catch (Exception e) {
                    Log.e(TAG, "overlay settings failed", e);
                }
                toast("Salli SezBotsin päällä näkyminen");
                return;
            }

            final TextView b = new TextView(context);
            b.setText("SEZ");
            b.setTextColor(Color.WHITE);
            b.setTextSize(13.0f);
            b.setGravity(Gravity.CENTER);
            b.setPadding(dp(12), dp(9), dp(12), dp(9));
            b.setBackground(rounded(Color.rgb(8, 100, 165), Color.rgb(0, 210, 255), 14));
            if (Build.VERSION.SDK_INT >= 21) {
                b.setElevation(dp(8));
            }

            SharedPreferences sp = prefs();
            buttonParams = new WindowManager.LayoutParams(
                    WindowManager.LayoutParams.WRAP_CONTENT,
                    WindowManager.LayoutParams.WRAP_CONTENT,
                    overlayType(),
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
                    PixelFormat.TRANSLUCENT);
            buttonParams.gravity = Gravity.TOP | Gravity.START;
            buttonParams.x = sp.getInt("btn_x", dp(12));
            buttonParams.y = sp.getInt("btn_y", dp(180));

            b.setOnTouchListener(new View.OnTouchListener() {
                private float downRawX;
                private float downRawY;
                private int downX;
                private int downY;
                private boolean dragging;

                @Override
                public boolean onTouch(View v, MotionEvent e) {
                    switch (e.getActionMasked()) {
                        case MotionEvent.ACTION_DOWN:
                            downRawX = e.getRawX();
                            downRawY = e.getRawY();
                            downX = buttonParams.x;
                            downY = buttonParams.y;
                            dragging = false;
                            return true;
                        case MotionEvent.ACTION_MOVE:
                            float dx = e.getRawX() - downRawX;
                            float dy = e.getRawY() - downRawY;
                            if (Math.abs(dx) > dp(6) || Math.abs(dy) > dp(6)) {
                                dragging = true;
                            }
                            if (dragging) {
                                buttonParams.x = downX + (int) dx;
                                buttonParams.y = downY + (int) dy;
                                try {
                                    wm.updateViewLayout(b, buttonParams);
                                } catch (Throwable t) {
                                    Log.e(TAG, "button drag failed", t);
                                }
                            }
                            return true;
                        case MotionEvent.ACTION_UP:
                            if (!dragging) {
                                try {
                                    toggleMenu();
                                } catch (Throwable t) {
                                    Log.e(TAG, "button click failed", t);
                                    toastError(t);
                                }
                            } else {
                                saveButtonPos();
                            }
                            return true;
                        case MotionEvent.ACTION_CANCEL:
                            saveButtonPos();
                            return true;
                        default:
                            return false;
                    }
                }
            });

            wm.addView(b, buttonParams);
            button = b;
        } catch (Throwable t) {
            button = null;
            Log.e(TAG, "attach failed", t);
            toastError(t);
        }
    }

    private void toggleMenu() {
        try {
            if (menuPopup != null && menuPopup.isShowing()) {
                hideMenu();
            } else {
                showMenu();
            }
        } catch (Throwable t) {
            Log.e(TAG, "toggleMenu failed", t);
            toastError(t);
        }
    }

    private void showMenu() {
        try {
            NioBotEngine engine = BotForegroundService.Companion.engine(context);
            if (engine == null) {
                toast("SEZ: engine not ready");
                return;
            }
            AppPrefs prefs = engine.getPrefs();
            if (prefs == null) {
                toast("SEZ: prefs not ready");
                return;
            }
            try {
                engine.buyMassBoost24hForEligible();
            } catch (Throwable t) {
                Log.e(TAG, "auto mass boost failed", t);
            }

            ContextThemeWrapper ui = new ContextThemeWrapper(context, android.R.style.Theme_Material_Dialog);
            SharedPreferences sp = prefs();

            final LinearLayout panel = new LinearLayout(ui);
            panel.setOrientation(LinearLayout.VERTICAL);
            panel.setPadding(dp(16), dp(14), dp(16), dp(14));
            panel.setBackground(panelBackground());

            final ScrollView scroll = new ScrollView(ui);
            scroll.setFillViewport(true);
            scroll.addView(panel, new ScrollView.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

            LinearLayout header = new LinearLayout(ui);
            header.setOrientation(LinearLayout.HORIZONTAL);
            header.setGravity(Gravity.CENTER_VERTICAL);
            TextView title = text(ui, "SezBots", 20.0f, Color.WHITE, true);
            TextView drag = text(ui, "⠿", 22.0f, Color.rgb(125, 145, 170), false);
            drag.setPadding(dp(8), 0, dp(2), 0);
            header.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.0f));
            header.addView(drag);
            panel.addView(header);
            panel.addView(text(ui, "⚡ EMG RUSH MODE", 13.0f, Color.rgb(0, 210, 255), true));

            View divider = new View(ui);
            divider.setBackgroundColor(Color.rgb(38, 52, 68));
            LinearLayout.LayoutParams divLp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, dp(1));
            divLp.topMargin = dp(10);
            divLp.bottomMargin = dp(10);
            panel.addView(divider, divLp);

            boolean active = engine.isAnyActive();
            TextView status = text(ui, active ? "● Connected" : "○ Not connected", 12.0f,
                    active ? Color.rgb(90, 220, 150) : Color.rgb(150, 165, 185), false);
            panel.addView(status);

            panel.addView(label(ui, "Party code"));
            final AutoCompleteTextView party = input(ui, "Esim. ABCD",
                    recent("recent_codes", prefs.getLastPartyCode()));
            party.setText(prefs.getLastPartyCode());
            panel.addView(party, inputLp());

            panel.addView(label(ui, "Target name"));
            final AutoCompleteTextView name = input(ui, "Esim. Pelaaja",
                    recent("recent_names", prefs.getLastTarget()));
            name.setText(prefs.getLastTarget());
            panel.addView(name, inputLp());

            final TextView summary = text(ui, summaryText(party, name), 11.0f,
                    Color.rgb(120, 200, 235), false);
            LinearLayout.LayoutParams summaryLp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            summaryLp.bottomMargin = dp(6);
            panel.addView(summary, summaryLp);

            TextWatcher watcher = new TextWatcher() {
                @Override
                public void beforeTextChanged(CharSequence s, int start, int count, int after) {
                }

                @Override
                public void onTextChanged(CharSequence s, int start, int before, int count) {
                }

                @Override
                public void afterTextChanged(Editable s) {
                    summary.setText(summaryText(party, name));
                }
            };
            party.addTextChangedListener(watcher);
            name.addTextChangedListener(watcher);
            party.setImeOptions(EditorInfo.IME_ACTION_NEXT);
            party.setOnEditorActionListener(new TextView.OnEditorActionListener() {
                @Override
                public boolean onEditorAction(TextView v, int actionId, KeyEvent event) {
                    if (actionId == EditorInfo.IME_ACTION_NEXT) {
                        name.requestFocus();
                        return true;
                    }
                    return false;
                }
            });
            name.setImeOptions(EditorInfo.IME_ACTION_DONE);
            name.setOnEditorActionListener(new TextView.OnEditorActionListener() {
                @Override
                public boolean onEditorAction(TextView v, int actionId, KeyEvent event) {
                    if (actionId == EditorInfo.IME_ACTION_DONE) {
                        hideKeyboard(v);
                        return true;
                    }
                    return false;
                }
            });

            final boolean[] emgOn = {prefs.getDodgeEnabled() && prefs.getRespawnIfFarEnabled()};
            final TextView emg = button(ui, emgOn[0] ? "⚡ EMG RUSH: ON" : "EMG RUSH: OFF",
                    emgOn[0] ? Color.rgb(0, 165, 145) : Color.rgb(55, 65, 80));
            emg.setTextSize(15.0f);
            LinearLayout.LayoutParams emgLp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, dp(54));
            emgLp.topMargin = dp(4);
            emgLp.bottomMargin = dp(2);
            panel.addView(emg, emgLp);
            TextView emgHint = text(ui, "Dodge + respawn + rush", 11.0f, Color.rgb(130, 150, 175), false);
            emgHint.setGravity(Gravity.CENTER);
            panel.addView(emgHint);
            TextView massLabel = text(ui, "MASS BOOST: AUTO (3x)", 11.0f, Color.rgb(255, 200, 80), true);
            massLabel.setGravity(Gravity.CENTER);
            LinearLayout.LayoutParams massLp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            massLp.bottomMargin = dp(4);
            panel.addView(massLabel, massLp);

            LinearLayout connectRow = new LinearLayout(ui);
            connectRow.setOrientation(LinearLayout.HORIZONTAL);
            TextView connect = button(ui, "Connect", Color.rgb(0, 120, 150));
            TextView disconnect = button(ui, "Disconnect", Color.rgb(170, 45, 45));
            connectRow.addView(connect, buttonLp(1.0f));
            connectRow.addView(disconnect, buttonLp(1.0f));
            panel.addView(connectRow);

            LinearLayout actionRow = new LinearLayout(ui);
            actionRow.setOrientation(LinearLayout.HORIZONTAL);
            TextView add = button(ui, "Add 80", Color.rgb(45, 70, 105));
            TextView close = button(ui, "Close", Color.rgb(55, 65, 80));
            actionRow.addView(add, buttonLp(1.0f));
            actionRow.addView(close, buttonLp(1.0f));
            panel.addView(actionRow);

            final PopupWindow popup = new PopupWindow(scroll, dp(300), dp(340), true);
            popup.setWindowLayoutType(overlayType());
            popup.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            popup.setOutsideTouchable(true);
            popup.setInputMethodMode(PopupWindow.INPUT_METHOD_NEEDED);
            popup.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
            if (Build.VERSION.SDK_INT >= 21) {
                popup.setElevation(dp(12));
            }
            popup.setOnDismissListener(new PopupWindow.OnDismissListener() {
                @Override
                public void onDismiss() {
                    persistInputs(engine, party, name);
                    if (menuPopup == popup) {
                        menuPopup = null;
                    }
                }
            });

            menuX = sp.getInt("menu_x", dp(20));
            menuY = sp.getInt("menu_y", dp(60));

            header.setOnTouchListener(new View.OnTouchListener() {
                private float startRawX;
                private float startRawY;
                private int startX;
                private int startY;

                @Override
                public boolean onTouch(View v, MotionEvent e) {
                    switch (e.getActionMasked()) {
                        case MotionEvent.ACTION_DOWN:
                            startRawX = e.getRawX();
                            startRawY = e.getRawY();
                            startX = menuX;
                            startY = menuY;
                            if (v.getParent() != null) {
                                v.getParent().requestDisallowInterceptTouchEvent(true);
                            }
                            return true;
                        case MotionEvent.ACTION_MOVE:
                            menuX = startX + (int) (e.getRawX() - startRawX);
                            menuY = startY + (int) (e.getRawY() - startRawY);
                            try {
                                popup.update(menuX, menuY, -1, -1);
                            } catch (Throwable t) {
                                Log.e(TAG, "menu drag failed", t);
                            }
                            return true;
                        case MotionEvent.ACTION_UP:
                            saveMenuPos();
                            if (v.getParent() != null) {
                                v.getParent().requestDisallowInterceptTouchEvent(false);
                            }
                            return true;
                        case MotionEvent.ACTION_CANCEL:
                            if (v.getParent() != null) {
                                v.getParent().requestDisallowInterceptTouchEvent(false);
                            }
                            return true;
                        default:
                            return false;
                    }
                }
            });

            connect.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    try {
                        String code = party.getText().toString().trim().toUpperCase(Locale.ROOT);
                        String target = name.getText().toString().trim();
                        if (code.length() == 0) {
                            toast("Syötä party-koodi");
                            return;
                        }
                        if (target.length() == 0) {
                            toast("Syötä target-nimi");
                            return;
                        }
                        persistInputs(engine, party, name);
                        engine.connectAndTrackAll(code, target, null);
                        BotForegroundService.Companion.startForegroundIfNeeded(context);
                        toast("Yhdistetään...");
                        hideMenu();
                    } catch (Throwable t) {
                        Log.e(TAG, "connect failed", t);
                        toastError(t);
                    }
                }
            });

            disconnect.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    try {
                        persistInputs(engine, party, name);
                        engine.disconnectAll(null);
                        toast("Disconnected");
                        hideMenu();
                    } catch (Throwable t) {
                        Log.e(TAG, "disconnect failed", t);
                        toastError(t);
                    }
                }
            });

            final boolean[] addRunning = {false};
            add.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    if (addRunning[0]) {
                        toast("Luonti on jo käynnissä...");
                        return;
                    }
                    addRunning[0] = true;
                    try {
                        persistInputs(engine, party, name);
                        Function0<Unit> onOne = new Function0<Unit>() {
                            @Override
                            public Unit invoke() {
                                return Unit.INSTANCE;
                            }
                        };
                        Function3<Integer, Integer, String, Unit> onDone =
                                new Function3<Integer, Integer, String, Unit>() {
                            @Override
                            public Unit invoke(Integer created, Integer failed, String message) {
                                addRunning[0] = false;
                                engine.buyMassBoost24hForEligible();
                                toast("Valmis: " + created + " luotu, " + failed + " epäonnistui");
                                return Unit.INSTANCE;
                            }
                        };
                        engine.createGuestBotsAsync(80, onOne, onDone);
                        toast("Luodaan botteja (max 80)...");
                    } catch (Throwable t) {
                        addRunning[0] = false;
                        Log.e(TAG, "add bots failed", t);
                        toastError(t);
                    }
                }
            });

            close.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    persistInputs(engine, party, name);
                    hideMenu();
                }
            });

            emg.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    try {
                        emgOn[0] = !emgOn[0];
                        engine.setDodgeEnabled(emgOn[0]);
                        engine.setRespawnIfFar(Boolean.valueOf(emgOn[0]), Float.valueOf(3500.0f));
                        emg.setText(emgOn[0] ? "⚡ EMG RUSH: ON" : "EMG RUSH: OFF");
                        emg.setBackground(rounded(emgOn[0] ? Color.rgb(0, 150, 136) : Color.rgb(60, 72, 88),
                                Color.rgb(0, 210, 255), 12));
                    } catch (Throwable t) {
                        Log.e(TAG, "emg toggle failed", t);
                        toastError(t);
                    }
                }
            });

            popup.showAtLocation(scroll, Gravity.TOP | Gravity.START, menuX, menuY);
            menuPopup = popup;
        } catch (Throwable t) {
            menuPopup = null;
            Log.e(TAG, "showMenu failed", t);
            toastError(t);
        }
    }

    private void hideMenu() {
        try {
            if (menuPopup != null) {
                menuPopup.dismiss();
                menuPopup = null;
            }
        } catch (Throwable t) {
            menuPopup = null;
            Log.e(TAG, "hideMenu failed", t);
        }
    }

    private void persistInputs(NioBotEngine engine, AutoCompleteTextView party, AutoCompleteTextView name) {
        try {
            String code = party.getText().toString().trim().toUpperCase(Locale.ROOT);
            String target = name.getText().toString().trim();
            if (code.length() > 0) {
                saveRecent("recent_codes", code);
            }
            if (target.length() > 0) {
                saveRecent("recent_names", target);
            }
            engine.saveLastInputs(code, target);
        } catch (Throwable t) {
            Log.e(TAG, "persist inputs failed", t);
        }
    }

    private String summaryText(AutoCompleteTextView party, AutoCompleteTextView name) {
        String code = party.getText().toString().trim().toUpperCase(Locale.ROOT);
        String target = name.getText().toString().trim();
        return "Party: " + (code.length() == 0 ? "—" : code)
                + "    Target: " + (target.length() == 0 ? "—" : target);
    }

    private void hideKeyboard(View view) {
        try {
            InputMethodManager imm = (InputMethodManager) context.getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null) {
                imm.hideSoftInputFromWindow(view.getWindowToken(), 0);
            }
        } catch (Throwable ignored) {
        }
    }

    private TextView text(Context ui, String value, float size, int color, boolean bold) {
        TextView v = new TextView(ui);
        v.setText(value);
        v.setTextSize(size);
        v.setTextColor(color);
        if (bold) {
            v.setTypeface(null, android.graphics.Typeface.BOLD);
        }
        return v;
    }

    private TextView label(Context ui, String value) {
        TextView v = text(ui, value, 12.0f, Color.rgb(150, 168, 188), true);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(8);
        lp.bottomMargin = dp(4);
        v.setLayoutParams(lp);
        return v;
    }

    private AutoCompleteTextView input(Context ui, String hint, String[] suggestions) {
        AutoCompleteTextView v = new AutoCompleteTextView(ui);
        v.setHint(hint);
        v.setHintTextColor(Color.rgb(120, 138, 158));
        v.setTextColor(Color.WHITE);
        v.setTextSize(15.0f);
        v.setSingleLine(true);
        v.setInputType(InputType.TYPE_CLASS_TEXT);
        v.setPadding(dp(12), dp(10), dp(12), dp(10));
        v.setBackground(rounded(Color.rgb(28, 36, 48), Color.rgb(46, 62, 80), 10));
        v.setThreshold(1);
        if (suggestions.length > 0) {
            v.setAdapter(new ArrayAdapter<String>(ui,
                    android.R.layout.simple_dropdown_item_1line, suggestions));
        }
        return v;
    }

    private LinearLayout.LayoutParams inputLp() {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(48));
        lp.bottomMargin = dp(6);
        return lp;
    }

    private TextView button(Context ui, String value, int color) {
        TextView v = text(ui, value, 14.0f, Color.WHITE, true);
        v.setGravity(Gravity.CENTER);
        v.setPadding(dp(8), dp(12), dp(8), dp(12));
        v.setBackground(rounded(color, Color.rgb(70, 90, 115), 10));
        v.setClickable(true);
        v.setFocusable(true);
        return v;
    }

    private LinearLayout.LayoutParams buttonLp(float weight) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, dp(46), weight);
        lp.setMargins(dp(4), dp(4), dp(4), dp(4));
        return lp;
    }

    private TextView pill(Context ui, String value, int color) {
        TextView v = text(ui, value, 12.0f, Color.WHITE, true);
        v.setGravity(Gravity.CENTER);
        v.setPadding(dp(12), dp(8), dp(12), dp(8));
        v.setBackground(rounded(color, Color.rgb(0, 210, 255), 12));
        v.setClickable(true);
        v.setFocusable(true);
        return v;
    }

    private GradientDrawable panelBackground() {
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.rgb(16, 21, 30));
        bg.setCornerRadius(dp(18));
        bg.setStroke(dp(1), Color.rgb(0, 170, 235));
        return bg;
    }

    private GradientDrawable rounded(int color, int stroke, int radiusDp) {
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(color);
        bg.setCornerRadius(dp(radiusDp));
        if (stroke != Color.TRANSPARENT) {
            bg.setStroke(dp(1), stroke);
        }
        return bg;
    }

    private String[] recent(String key, String current) {
        SharedPreferences sp = prefs();
        String raw = sp.getString(key, "");
        LinkedHashSet<String> set = new LinkedHashSet<String>();
        if (current != null && current.trim().length() > 0) {
            set.add(current.trim());
        }
        for (String s : raw.split("\\n")) {
            if (s != null && s.trim().length() > 0) {
                set.add(s.trim());
            }
        }
        return set.toArray(new String[0]);
    }

    private void saveRecent(String key, String value) {
        SharedPreferences sp = prefs();
        String raw = sp.getString(key, "");
        LinkedHashSet<String> set = new LinkedHashSet<String>();
        set.add(value);
        for (String s : raw.split("\\n")) {
            if (s != null && s.trim().length() > 0) {
                set.add(s.trim());
            }
        }
        StringBuilder sb = new StringBuilder();
        int i = 0;
        for (String s : set) {
            if (i++ >= 10) {
                break;
            }
            if (sb.length() > 0) {
                sb.append('\n');
            }
            sb.append(s);
        }
        sp.edit().putString(key, sb.toString()).apply();
    }

    private void saveButtonPos() {
        if (buttonParams != null) {
            prefs().edit().putInt("btn_x", buttonParams.x).putInt("btn_y", buttonParams.y).apply();
        }
    }

    private void saveMenuPos() {
        prefs().edit().putInt("menu_x", menuX).putInt("menu_y", menuY).apply();
    }

    private SharedPreferences prefs() {
        return context.getSharedPreferences(PREFS, 0);
    }

    private void toast(String message) {
        try {
            Toast.makeText(context, message, Toast.LENGTH_SHORT).show();
        } catch (Throwable ignored) {
        }
    }

    private void toastError(Throwable t) {
        String msg = t.getClass().getSimpleName();
        if (t.getMessage() != null) {
            msg = msg + ": " + t.getMessage();
        }
        toast("SEZ: " + msg);
    }

    private int overlayType() {
        if (Build.VERSION.SDK_INT >= 26) {
            return WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY;
        }
        return WindowManager.LayoutParams.TYPE_PHONE;
    }

    private int dp(int value) {
        return (int) (value * context.getResources().getDisplayMetrics().density + 0.5f);
    }
}
