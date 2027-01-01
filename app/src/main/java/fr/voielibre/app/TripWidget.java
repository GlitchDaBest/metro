package fr.voielibre.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.util.Log;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;

/** Widget « Rentrer chez moi » : heure d'arrivée au domicile et au travail en partant maintenant. Toucher une ligne lance le calcul depuis la vraie position. */
public final class TripWidget extends AppWidgetProvider {
    static final String TICK = "fr.voielibre.app.TRAJETS", REFRESH = "fr.voielibre.app.TRAJETS_ACTUALISER";
    private static final long RECENT = 30 * 60_000;

    static void update(Context c) { c.sendBroadcast(new Intent(c, TripWidget.class).setAction(TICK)); }
    @Override public void onReceive(Context c, Intent i) {
        PendingResult done = goAsync(); Context app = c.getApplicationContext();
        DeparturesWidget.WORK.execute(() -> { try { refresh(app); } catch (RuntimeException e) { Log.e("VoieLibre", "Widget trajet", e); } finally { if (done != null) done.finish(); } });
    }
    static void refresh(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c); int[] ids = m.getAppWidgetIds(new ComponentName(c, TripWidget.class)); AlarmManager alarms = c.getSystemService(AlarmManager.class); PendingIntent tick = broadcast(c, TICK);
        if (ids.length == 0) { alarms.cancel(tick); return; }
        JSONObject places = Live.favorites(c).optJSONObject("places"); JSONObject home = places == null ? null : places.optJSONObject("home"), work = places == null ? null : places.optJSONObject("work"); long now = System.currentTimeMillis();
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_trip); v.setOnClickPendingIntent(R.id.refresh, broadcast(c, REFRESH)); v.setTextViewText(R.id.state, "Mis à jour à " + Plan.hour(now));
        long a = row(c, v, now, home, work, "Domicile", "go:home", R.id.home, R.id.home_name, R.id.home_text, R.id.home_time), b = row(c, v, now, work, home, "Travail", "go:work", R.id.work, R.id.work_name, R.id.work_text, R.id.work_time);
        v.setViewVisibility(R.id.message, home == null && work == null ? View.VISIBLE : View.GONE); v.setOnClickPendingIntent(R.id.root, Alerts.open(c, 70, ""));
        m.updateAppWidget(ids, v);
        // Une fois le départ passé, l'heure d'arrivée ne vaut plus rien : on recalcule au prochain allumage de l'écran, sans réveiller le téléphone
        long next = Math.min(a == 0 ? Long.MAX_VALUE : a, b == 0 ? Long.MAX_VALUE : b); if (next < Long.MAX_VALUE) alarms.set(AlarmManager.RTC, Math.max(now + 5 * 60_000, next + 30_000), tick); else alarms.cancel(tick);
    }
    /** Affiche une destination et renvoie l'heure de départ conseillée, 0 s'il n'y en a pas. */
    private static long row(Context c, RemoteViews v, long now, JSONObject to, JSONObject other, String name, String target, int row, int title, int text, int time) {
        v.setViewVisibility(row, to == null ? View.GONE : View.VISIBLE); if (to == null) return 0;
        v.setOnClickPendingIntent(row, Alerts.open(c, 70 + name.length(), target)); v.setTextViewText(title, name); v.setTextViewText(time, "");
        JSONObject from = null; String where = ""; SharedPreferences p = Live.prefs(c); long seen = p.getLong("vue", 0); String[] s = p.getString("position", "").split(",");
        try {
            if (s.length == 2 && now - seen < RECENT) { from = new JSONObject().put("lat", Double.parseDouble(s[0])).put("lon", Double.parseDouble(s[1])); where = "depuis votre position de " + Plan.hour(seen); }
            else if (other != null) { from = other; where = "Domicile".equals(name) ? "depuis le travail" : "depuis le domicile"; }
            if (from == null) { v.setTextViewText(text, "Touchez pour calculer depuis ici"); return 0; }
            if (near(from, to)) { v.setTextViewText(text, "Vous y êtes"); return 0; }
            Plan b = null; for (Plan x : Plan.search(from, to, now, false, "")) if (b == null || x.end < b.end) b = x;
            if (b == null) { v.setTextViewText(text, "Aucun trajet trouvé " + where); return 0; }
            v.setTextViewText(time, Plan.hour(b.end)); v.setContentDescription(time, "Arrivée à " + Plan.hour(b.end)); v.setTextViewText(text, "Départ " + Plan.hour(b.start) + (b.lines.isEmpty() ? " à pied" : ", " + b.lines) + ", " + where); return b.start;
        } catch (IOException | JSONException | NumberFormatException e) { v.setTextViewText(text, "Hors ligne. Touchez la flèche pour réessayer."); return now + RECENT; }
    }
    static boolean near(JSONObject a, JSONObject b) { double y = (a.optDouble("lat") - b.optDouble("lat")) * 111_000, x = (a.optDouble("lon") - b.optDouble("lon")) * 111_000 * Math.cos(Math.toRadians(a.optDouble("lat"))); return Math.hypot(x, y) < 300; }
    private static PendingIntent broadcast(Context c, String action) { return PendingIntent.getBroadcast(c, 71, new Intent(c, TripWidget.class).setAction(action), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT); }
}
