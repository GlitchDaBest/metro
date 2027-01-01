package fr.voielibre.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Widget : prochains départs d'un arrêt favori. Heures absolues, toujours justes même entre deux actualisations. */
public final class DeparturesWidget extends AppWidgetProvider {
    static final String TICK = "fr.voielibre.app.WIDGET", REFRESH = "fr.voielibre.app.WIDGET_ACTUALISER", NEXT = "fr.voielibre.app.WIDGET_SUIVANT";
    private static final long FRESH = 10 * 60_000, TICK_MIN = 60_000;
    static final ExecutorService WORK = Executors.newSingleThreadExecutor();

    static void update(Context c) { c.sendBroadcast(new Intent(c, DeparturesWidget.class).setAction(TICK)); }

    @Override public void onReceive(Context c, Intent i) {
        String a = i.getAction() == null ? "" : i.getAction(); SharedPreferences p = Live.prefs(c);
        if (AppWidgetManager.ACTION_APPWIDGET_DELETED.equals(a)) { p.edit().remove("widget" + i.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 0)).apply(); return; }
        if (NEXT.equals(a)) { String k = "widget" + i.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 0); p.edit().putInt(k, p.getInt(k, 0) + 1).apply(); }
        PendingResult done = goAsync(); Context app = c.getApplicationContext();
        WORK.execute(() -> { try { refresh(app, REFRESH.equals(a)); } catch (RuntimeException e) { Log.e("VoieLibre", "Widget", e); } finally { if (done != null) done.finish(); } });
    }

    static void refresh(Context c, boolean force) {
        AppWidgetManager m = AppWidgetManager.getInstance(c); int[] ids = m.getAppWidgetIds(new ComponentName(c, DeparturesWidget.class));
        AlarmManager alarms = c.getSystemService(AlarmManager.class); PendingIntent tick = broadcast(c, TICK, 0);
        if (ids.length == 0) { alarms.cancel(tick); return; }
        List<JSONObject> stops = Live.list(Live.favorites(c), "stops"); SharedPreferences p = Live.prefs(c);
        long now = System.currentTimeMillis(), next = now + FRESH; Map<String, JSONObject> loaded = new LinkedHashMap<>();
        for (int id : ids) {
            if (stops.isEmpty()) { m.updateAppWidget(id, empty(c)); continue; }
            JSONObject stop = stops.get(Math.floorMod(p.getInt("widget" + id, 0), stops.size())); String sid = Live.text(stop, "id"); int rows = rows(m.getAppWidgetOptions(id));
            JSONObject board = loaded.containsKey(sid) ? loaded.get(sid) : cached(p, sid);
            if (!loaded.containsKey(sid) && (force || board == null || now - board.optLong("seen") > FRESH || groups(board, now).isEmpty())) {
                m.updateAppWidget(id, draw(c, id, stop, board, now, rows, stops.size(), "Actualisation…"));
                try { board = new JSONObject().put("seen", now).put("rows", Live.departures(Live.stop(sid, 60))); save(p, stops, sid, board); }
                catch (IOException | JSONException e) { Log.w("VoieLibre", "Widget : " + e.getMessage()); if (board == null) board = new JSONObject(); try { board.put("failed", true); } catch (JSONException x) { /* clé constante */ } }
            }
            loaded.put(sid, board); m.updateAppWidget(id, draw(c, id, stop, board, now, rows, stops.size(), null));
            for (List<JSONObject> g : groups(board, now)) next = Math.min(next, g.get(0).optLong("at") + 30_000);
        }
        // Sans réveiller le téléphone : la mise à jour attend que l'écran soit allumé
        if (!stops.isEmpty()) alarms.set(AlarmManager.RTC, Math.max(now + TICK_MIN, next), tick); else alarms.cancel(tick);
    }
    private static JSONObject cached(SharedPreferences p, String stop) {
        try { return new JSONObject(p.getString("departs", "{}")).optJSONObject(stop); } catch (JSONException e) { return null; }
    }
    private static void save(SharedPreferences p, List<JSONObject> stops, String stop, JSONObject board) throws JSONException {
        JSONObject all = new JSONObject();
        for (JSONObject s : stops) { String id = Live.text(s, "id"); JSONObject old = id.equals(stop) ? board : cached(p, id); if (old != null) all.put(id, old); }
        p.edit().putString("departs", all.toString()).apply();
    }
    /** Une ligne du widget par direction, avec ses prochains passages. */
    static List<List<JSONObject>> groups(JSONObject board, long now) {
        Map<String, List<JSONObject>> out = new LinkedHashMap<>(); JSONArray a = board == null ? null : board.optJSONArray("rows");
        for (int i = 0; a != null && i < a.length(); i++) {
            JSONObject d = a.optJSONObject(i); if (d == null || d.optLong("at") < now - 30_000) continue;
            out.computeIfAbsent(d.optString("code") + "|" + d.optString("to"), k -> new ArrayList<>()).add(d);
        }
        return new ArrayList<>(out.values());
    }
    static int rows(Bundle o) { int h = o == null ? 0 : o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT); return h <= 0 ? 3 : Math.max(1, Math.min(8, (h - 62) / 38)); }

    private static RemoteViews empty(Context c) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget); v.setTextViewText(R.id.name, "Voie Libre"); v.setTextViewText(R.id.state, ""); v.removeAllViews(R.id.rows);
        v.setViewVisibility(R.id.next, View.GONE); v.setViewVisibility(R.id.refresh, View.GONE); v.setViewVisibility(R.id.message, View.VISIBLE); v.setTextViewText(R.id.message, "Ajoutez un arrêt en favori dans l’application : ses départs s’afficheront ici.");
        v.setOnClickPendingIntent(R.id.root, Alerts.open(c, 20, "")); return v;
    }
    private static RemoteViews draw(Context c, int id, JSONObject stop, JSONObject board, long now, int rows, int count, String busy) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget); SimpleDateFormat hour = new SimpleDateFormat("HH:mm", Locale.FRANCE);
        long seen = board == null ? 0 : board.optLong("seen"); boolean failed = board != null && board.optBoolean("failed");
        v.setTextViewText(R.id.name, Live.text(stop, "name"));
        v.setTextViewText(R.id.state, busy != null ? busy : failed ? (seen > 0 ? "Hors ligne, données de " + hour.format(new Date(seen)) : "Service injoignable") : "Mis à jour à " + hour.format(new Date(seen)));
        List<List<JSONObject>> groups = groups(board, now); v.removeAllViews(R.id.rows);
        for (List<JSONObject> g : groups.subList(0, Math.min(rows, groups.size()))) {
            JSONObject d = g.get(0); RemoteViews r = new RemoteViews(c.getPackageName(), R.layout.widget_row); String code = d.optString("code");
            r.setImageViewBitmap(R.id.badge, badge(c, code, d.optInt("color"), d.optInt("text"), d.optBoolean("round"))); r.setContentDescription(R.id.badge, "Ligne " + code);
            r.setTextViewText(R.id.to, d.optString("to")); time(c, r, R.id.first, d, hour);
            if (g.size() > 1) time(c, r, R.id.second, g.get(1), hour); else r.setViewVisibility(R.id.second, View.GONE);
            v.addView(R.id.rows, r);
        }
        v.setViewVisibility(R.id.message, groups.isEmpty() && busy == null ? View.VISIBLE : View.GONE); v.setTextViewText(R.id.message, failed ? "Touchez la flèche pour réessayer." : "Aucun passage prévu pour le moment.");
        v.setViewVisibility(R.id.next, count > 1 ? View.VISIBLE : View.GONE);
        v.setOnClickPendingIntent(R.id.next, broadcast(c, NEXT, id)); v.setOnClickPendingIntent(R.id.refresh, broadcast(c, REFRESH, id)); v.setOnClickPendingIntent(R.id.root, Alerts.open(c, 100 + id, "stop:" + Live.text(stop, "id")));
        return v;
    }
    private static void time(Context c, RemoteViews r, int view, JSONObject d, SimpleDateFormat hour) {
        boolean live = d.optBoolean("live"); String t = hour.format(new Date(d.optLong("at")));
        r.setTextViewText(view, t); r.setTextColor(view, c.getColor(live ? R.color.live : R.color.soft)); r.setContentDescription(view, t + (live ? ", temps réel" : ", horaire théorique"));
    }
    private static Bitmap badge(Context c, String code, int color, int text, boolean round) {
        float k = c.getResources().getDisplayMetrics().density; String s = code.length() > 7 ? code.substring(0, 7) : code;
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG); p.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.BOLD)); p.setTextSize(14 * k); p.setTextAlign(Paint.Align.CENTER);
        float h = 26 * k, w = Math.max(round && s.length() < 3 ? h : 32 * k, p.measureText(s) + 12 * k); Bitmap b = Bitmap.createBitmap(Math.round(w), Math.round(h), Bitmap.Config.ARGB_8888); Canvas x = new Canvas(b);
        p.setColor(color); float r = round ? h / 2 : 6 * k; x.drawRoundRect(0, 0, w, h, r, r, p); p.setColor(text); x.drawText(s, w / 2, h / 2 - (p.ascent() + p.descent()) / 2, p); return b;
    }
    private static PendingIntent broadcast(Context c, String action, int id) {
        return PendingIntent.getBroadcast(c, id, new Intent(c, DeparturesWidget.class).setAction(action).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
}
