package fr.voielibre.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Collections;
import java.util.Locale;

/** Affiche l'interface embarquée (assets/www) et lui prête les fonctions du téléphone. */
public final class MainActivity extends Activity {
    /** Domaine réservé par Android aux fichiers locaux : donne une origine HTTPS, exigée pour le GPS. */
    static final String HOST = "appassets.androidplatform.net";
    private static final int LOCATION = 1, NOTIFICATIONS = 2;
    static final String TARGET = "ecran";
    private WebView web;
    private volatile String target = "";
    private String insets = "";
    private Updater updater;
    private GeolocationPermissions.Callback waiting;
    private String waitingOrigin;

    @SuppressLint("SetJavaScriptEnabled")
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state); if (state == null) aim(getIntent());
        web = new WebView(this);
        web.setBackgroundColor(Color.TRANSPARENT);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setGeolocationEnabled(true);
        s.setAllowFileAccess(false); s.setAllowContentAccess(false); s.setTextZoom(100);
        s.setUserAgentString("VoieLibre-Android/" + version()); // Transitous exige que l'application s'identifie
        updater = new Updater(this, status -> runOnUiThread(() -> { if (web != null) web.evaluateJavascript("window.vlUpdate&&vlUpdate(" + status + ")", null); }));
        web.addJavascriptInterface(new Bridge(), "VLNative");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback cb) {
                if (RideService.allowed(MainActivity.this)) { cb.invoke(origin, true, false); return; }
                waiting = cb; waitingOrigin = origin;
                requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, LOCATION);
            }
        });
        setContentView(web);
        if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
        else getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        web.setOnApplyWindowInsetsListener((v, i) -> { applyInsets(i); return i; });
        statusBar(false);
        web.loadUrl("https://" + HOST + "/www/index.html");
    }

    private void aim(Intent i) { String t = i == null ? null : i.getStringExtra(TARGET); if (t != null && !t.isEmpty()) target = t; }
    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); aim(i); web.evaluateJavascript("window.vlOpen&&vlOpen()", null); }

    private void applyInsets(WindowInsets i) {
        int top, bottom, keyboard = 0;
        if (Build.VERSION.SDK_INT >= 30) {
            android.graphics.Insets b = i.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            top = b.top; bottom = b.bottom; keyboard = i.getInsets(WindowInsets.Type.ime()).bottom;
        } else { top = i.getStableInsetTop(); bottom = i.getStableInsetBottom(); keyboard = Math.max(0, i.getSystemWindowInsetBottom() - bottom) > 0 ? i.getSystemWindowInsetBottom() : 0; }
        float d = getResources().getDisplayMetrics().density;
        web.setPadding(0, 0, 0, 0);
        ((View) web.getParent()).setPadding(0, 0, 0, keyboard);
        insets = String.format(Locale.US, "document.documentElement.style.setProperty('--sat','%.1fpx');document.documentElement.style.setProperty('--sab','%.1fpx');window.dispatchEvent(new Event('resize'))", top / d, keyboard > 0 ? 0 : bottom / d);
        web.evaluateJavascript(insets, null);
    }

    /** Icônes claires sur fond bleu (guidage) ou en thème sombre, foncées sur la carte claire. */
    private void statusBar(boolean onBlue) {
        boolean night = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController(); if (c == null) return;
            c.setSystemBarsAppearance(!night && !onBlue ? WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS : 0, WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS);
            c.setSystemBarsAppearance(!night ? WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS : 0, WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
        } else {
            View v = getWindow().getDecorView(); int f = v.getSystemUiVisibility() & ~(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
            if (!night) f |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR | (onBlue ? 0 : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
            v.setSystemUiVisibility(f);
        }
    }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        if (code == NOTIFICATIONS) { web.evaluateJavascript("window.vlAllowed&&vlAllowed()", null); return; }
        if (code != LOCATION || waiting == null) return;
        waiting.invoke(waitingOrigin, RideService.allowed(this), false); waiting = null;
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("!!(window.vlBack && vlBack())", handled -> { if (!"true".equals(handled)) moveTaskToBack(true); });
    }

    @Override protected void onResume() { super.onResume(); updater.resume(); }
    @Override protected void onDestroy() { updater.close(); web.destroy(); web = null; super.onDestroy(); }

    private String version() {
        try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (PackageManager.NameNotFoundException e) { return "1"; }
    }

    private static String mime(String path) {
        switch (path.substring(path.lastIndexOf('.') + 1)) {
            case "html": return "text/html";
            case "js": return "text/javascript";
            case "css": return "text/css";
            case "json": return "application/json";
            case "webp": return "image/webp";
            case "svg": return "image/svg+xml";
            case "png": return "image/png";
            case "woff2": return "font/woff2";
            default: return "text/plain";
        }
    }

    final class Client extends WebViewClient {
        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (!HOST.equals(u.getHost())) return null;
            String path = u.getPath() == null ? "" : u.getPath();
            if (path.startsWith("/gps/")) return new WebResourceResponse("application/octet-stream", null, new FeedStream(path.substring(5)));
            try {
                if (!path.startsWith("/www/") || path.contains("..")) throw new IOException(path);
                String type = mime(path); boolean text = !type.startsWith("image/png") && !type.startsWith("image/webp") && !type.startsWith("font");
                return new WebResourceResponse(type, text ? "utf-8" : null, getAssets().open(path.substring(1)));
            } catch (IOException e) {
                return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
            }
        }
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            if (HOST.equals(r.getUrl().getHost())) return false;
            if ("https".equals(r.getUrl().getScheme())) try { startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl())); } catch (Exception e) { Log.w("VoieLibre", "Aucun navigateur"); }
            return true;
        }
        @Override public void onPageFinished(WebView v, String url) { if (!insets.isEmpty()) v.evaluateJavascript(insets, null); }
    }

    /** Appelé depuis www/core.js et www/guide.js, sur un autre fil que l'écran. */
    final class Bridge {
        @JavascriptInterface public void vibrate(int ms) { Alerts.vibrate(MainActivity.this, ms); }
        @JavascriptInterface public void notify(String title, String text) { Alerts.show(MainActivity.this, title, text); }
        @JavascriptInterface public void speak(String text) { Alerts.speak(MainActivity.this, text); }
        @JavascriptInterface public void share(String text) {
            runOnUiThread(() -> startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), null)));
        }
        /** Recherche une mise à jour ; le résultat arrive dans window.vlUpdate. */
        @JavascriptInterface public void checkUpdate() { updater.check(); }
        @JavascriptInterface public void installUpdate() { updater.install(); }
        @JavascriptInterface public String version() { return MainActivity.this.version(); }
        /** Écran demandé par le widget ou une notification, une seule fois. */
        @JavascriptInterface public String opened() { String t = target; target = ""; return t; }
        /** Favoris et réglage de l'alerte, pour le widget et l'alerte qui tournent sans l'interface. */
        @JavascriptInterface public void setFavorites(String json) {
            if (json.equals(Live.prefs(MainActivity.this).getString("favoris", ""))) return;
            Live.prefs(MainActivity.this).edit().putString("favoris", json).commit(); Morning.schedule(MainActivity.this); Leave.schedule(MainActivity.this); DeparturesWidget.update(MainActivity.this); TripWidget.update(MainActivity.this);
        }
        @JavascriptInterface public boolean canNotify() { return Alerts.manager(MainActivity.this).areNotificationsEnabled(); }
        @JavascriptInterface public void testAlarm() { sendBroadcast(new Intent(MainActivity.this, Morning.class).setAction(Morning.TEST)); }
        @JavascriptInterface public void testCommute(String id) { sendBroadcast(Leave.test(MainActivity.this, id)); }
        /** Dernière position connue, gardée sur le téléphone pour le widget de trajet. */
        @JavascriptInterface public void setPosition(double lat, double lon) { Live.prefs(MainActivity.this).edit().putString("position", lat + "," + lon).putLong("vue", System.currentTimeMillis()).apply(); }
        /** Propose d'épingler un widget. Faux si l'écran d'accueil ne sait pas le faire. */
        @JavascriptInterface public boolean addWidget() { return pin(DeparturesWidget.class); }
        @JavascriptInterface public boolean addTripWidget() { return pin(TripWidget.class); }
        private boolean pin(Class<?> widget) {
            AppWidgetManager m = getSystemService(AppWidgetManager.class);
            return m != null && m.isRequestPinAppWidgetSupported() && m.requestPinAppWidget(new ComponentName(MainActivity.this, widget), null, null);
        }
        @JavascriptInterface public void askNotifications() {
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
                runOnUiThread(() -> requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATIONS));
        }
        /** Renvoie vrai si le service prend en charge les alertes de descente. */
        @JavascriptInterface public boolean startRide(String plan) {
            runOnUiThread(() -> { getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); statusBar(true); });
            if (!RideService.allowed(MainActivity.this)) return false;
            try { startForegroundService(new Intent(MainActivity.this, RideService.class).putExtra(RideService.PLAN, plan)); return true; }
            catch (RuntimeException e) { Log.w("VoieLibre", "Service refusé", e); return false; }
        }
        @JavascriptInterface public void stopRide() {
            stopService(new Intent(MainActivity.this, RideService.class));
            runOnUiThread(() -> { getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); statusBar(false); });
        }
    }
}
