package fr.voielibre.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.TimeZone;

/** « Partez maintenant » pour les trajets réguliers, et rappel du dernier départ d'une soirée. */
public final class Leave extends BroadcastReceiver {
    private static final String CHECK = "fr.voielibre.app.DEPART", TEST = "fr.voielibre.app.DEPART_ESSAI", LAST = "fr.voielibre.app.DERNIER";
    private static final String TARGET = "pour", STEP = "etape", TRY = "essai";
    private static final long MIN = 60_000;

    @Override public void onReceive(Context c, Intent i) {
        String a = i.getAction() == null ? "" : i.getAction(), id = i.getData() == null ? "" : i.getData().getSchemeSpecificPart().replaceFirst("^[^/]*/", "");
        PendingResult done = goAsync(); Context app = c.getApplicationContext();
        new Thread(() -> {
            try {
                if (LAST.equals(a)) { JSONObject l = find(app, "lasts", "key", id); if (l != null) last(app, l); }
                else { JSONObject t = find(app, "commutes", "id", id); if (t != null && TEST.equals(a)) test(app, t); else if (t != null && CHECK.equals(a)) { long target = i.getLongExtra(TARGET, 0); if (t.optBoolean("on") && Plan.hour(target).equals(Live.text(t, "at"))) check(app, t, target, /* un trajet modifié entre-temps annule l'ancien suivi */ i.getIntExtra(STEP, 0), i.getIntExtra(TRY, 0), System.currentTimeMillis()); } }
            } catch (RuntimeException e) { Log.e("VoieLibre", "Départ", e); } finally { if (done != null) done.finish(); }
        }).start();
    }
    private static JSONObject find(Context c, String list, String key, String id) { for (JSONObject o : Live.list(Live.favorites(c), list)) if (id.equals(Live.text(o, key))) return o; return null; }

    /* ---------- Programmation ---------- */
    /** Repose la première vérification de chaque trajet et chaque rappel, et retire ceux qui n'existent plus. */
    static synchronized void schedule(Context c) { schedule(c, System.currentTimeMillis()); }
    static synchronized void schedule(Context c, long now) {
        SharedPreferences p = Live.prefs(c); Set<String> set = new HashSet<>(); AlarmManager m = c.getSystemService(AlarmManager.class);
        for (JSONObject t : Live.list(Live.favorites(c), "commutes")) {
            String id = Live.text(t, "id"); if (!t.optBoolean("on") || id.isEmpty()) continue;
            long target = target(t, now); if (target == 0) continue;
            // Échéance déjà prise en charge : on prépare la suivante sans toucher au suivi en cours
            if (p.getLong("parti" + id, 0) == target) target = target(t, target + MIN);
            long at = target - ahead(t) * MIN;
            if (at <= now && target - t.optInt("dur", 60) * MIN <= now && t.optBoolean("arr", true)) { target = target(t, target + MIN); at = target - ahead(t) * MIN; } // trop tard pour aujourd'hui
            Alerts.wake(c, Math.max(at, now + 5_000), pending(c, intent(c, CHECK, "premier", id).putExtra(TARGET, target))); set.add("premier/" + id); set.add("suite/" + id);
        }
        for (JSONObject l : Live.list(Live.favorites(c), "lasts")) { String k = Live.text(l, "key"); long at = l.optLong("at") - 30 * MIN; if (at > now) { Alerts.wake(c, at, pending(c, intent(c, LAST, "dernier", k))); set.add("dernier/" + k); } }
        for (String old : p.getStringSet("departs-poses", new HashSet<>())) if (!set.contains(old)) { int s = old.indexOf('/'); String kind = old.substring(0, s); m.cancel(pending(c, intent(c, "dernier".equals(kind) ? LAST : CHECK, kind, old.substring(s + 1)))); }
        p.edit().putStringSet("departs-poses", set).apply();
    }
    private static long target(JSONObject t, long after) { return Morning.next(after, TimeZone.getDefault(), Live.text(t, "at"), t.optJSONArray("days")); }
    /** Minutes entre la première vérification et l'heure visée. */
    private static long ahead(JSONObject t) { return t.optBoolean("arr", true) ? Math.min(360, Math.max(5, t.optInt("dur", 60)) + t.optInt("lead", 10) + 25) : t.optInt("lead", 10) + 10; }
    private static Intent intent(Context c, String action, String kind, String id) { return new Intent(c, Leave.class).setAction(action).setData(Uri.fromParts("voielibre", kind + "/" + id, null)); }
    private static PendingIntent pending(Context c, Intent i) { return PendingIntent.getBroadcast(c, 40, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT); }
    static Intent test(Context c, String id) { return intent(c, TEST, "essai", id); }
    private static void follow(Context c, JSONObject t, long target, int step, int attempt, long at) { Alerts.wake(c, at, pending(c, intent(c, CHECK, "suite", Live.text(t, "id")).putExtra(TARGET, target).putExtra(STEP, step).putExtra(TRY, attempt))); }

    /* ---------- Trajet régulier ---------- */
    /** Meilleur trajet : le départ le plus tardif qui arrive à temps, sinon l'arrivée la plus proche. */
    static Plan best(JSONObject t, long target, long now) throws IOException, JSONException {
        JSONObject from = t.getJSONObject("from"), to = t.getJSONObject("to"); String q = Live.text(t, "q"); Plan b = null;
        if (t.optBoolean("arr", true)) {
            for (Plan p : Plan.search(from, to, target, true, q)) if (p.end <= target + MIN && p.start >= now - 2 * MIN && (b == null || p.start > b.start || p.start == b.start && p.end < b.end)) b = p;
            if (b != null) return b;
        }
        long since = t.optBoolean("arr", true) ? now : Math.max(now, target);
        for (Plan p : Plan.search(from, to, since, false, q)) if (p.start >= since - 2 * MIN && (b == null || p.end < b.end || p.end == b.end && p.start > b.start)) b = p;
        return b;
    }
    /** step 0 : on surveille ; step 1 : le voyageur est prévenu, on confirme au moment de partir. */
    static void check(Context c, JSONObject t, long target, int step, int attempt, long now) {
        String id = Live.text(t, "id"), to = Live.text(t.optJSONObject("to"), "name"); int lead = Math.max(1, t.optInt("lead", 10)); SharedPreferences p = Live.prefs(c);
        p.edit().putLong("parti" + id, target).apply(); if (step == 0 && attempt == 0) schedule(c, now);
        Plan b; try { b = best(t, target, now); } catch (IOException | JSONException e) { Log.w("VoieLibre", "Départ : " + e.getMessage()); lost(c, t, target, step, attempt, now); return; }
        if (b == null) { say(c, id, to + " : aucun trajet trouvé", "Le service est peut-être interrompu. Ouvrez Voie Libre pour chercher une autre solution."); return; }
        p.edit().putLong("prevu" + id, b.start).apply(); long left = b.start - now;
        String late = t.optBoolean("arr", true) && b.end > target + MIN ? " Vous arriverez après " + Plan.hour(target) + "." : "";
        if (step == 0 && left > lead * MIN + 90_000) { follow(c, t, target, 0, 0, Math.max(now + 2 * MIN, Math.min(b.start - lead * MIN, now + 15 * MIN))); return; }
        long m = Math.round(left / (double) MIN);
        if (step < 4 && m > 2) { say(c, id, step == 0 ? to + " : partez dans " + m + " min" : to + " : encore " + m + " min", b.details() + late); follow(c, t, target, step + 1, 0, b.start - MIN); return; }
        say(c, id, to + " : partez maintenant", b.details() + late);
    }
    /** Sans réseau : deux nouveaux essais, puis l'horaire déjà connu ou la durée habituelle. */
    private static void lost(Context c, JSONObject t, long target, int step, int attempt, long now) {
        if (attempt < 2) { follow(c, t, target, step, attempt + 1, now + 2 * MIN); return; }
        String id = Live.text(t, "id"); long known = Live.prefs(c).getLong("prevu" + id, 0), usual = t.optBoolean("arr", true) ? target - t.optInt("dur", 60) * MIN : target;
        long start = Math.abs(known - usual) < 2 * 3600_000 ? known : usual, warn = start - t.optInt("lead", 10) * MIN;
        if (step == 0 && warn > now + 3 * MIN) { follow(c, t, target, 0, 1, warn); return; }
        say(c, id, Live.text(t.optJSONObject("to"), "name") + " : partez vers " + Plan.hour(start), "Voie Libre n’a pas pu vérifier les horaires en direct : c’est l’heure habituelle.");
    }
    private static void say(Context c, String id, String title, String text) { Alerts.show(c, 50_000 + Math.floorMod(id.hashCode(), 10_000), title, text, "commute:" + id); }
    static void test(Context c, JSONObject t) {
        String id = Live.text(t, "id"), to = Live.text(t.optJSONObject("to"), "name"); long now = System.currentTimeMillis(), target = target(t, now);
        try { Plan b = target == 0 ? null : best(t, target, now); if (b == null) say(c, id, to + " : aucun trajet trouvé", "Vérifiez le départ, la destination et vos options."); else say(c, id, to + " : prochain départ à " + Plan.hour(b.start), new java.text.SimpleDateFormat("EEEE d MMMM", java.util.Locale.FRANCE).format(new java.util.Date(b.start)) + ". " + b.details()); }
        catch (IOException | JSONException e) { say(c, id, "Trajet non vérifié", "Voie Libre n’a pas pu joindre le service d’itinéraires."); }
    }

    /* ---------- Dernier départ ---------- */
    static void last(Context c, JSONObject l) {
        String line = Live.text(l, "line"), to = Live.text(l, "to"), stop = Live.text(l, "stop"), trip = Live.text(l, "trip"); long at = l.optLong("at"), now = System.currentTimeMillis(); boolean cancelled = false;
        try {
            JSONArray r = Live.stop(stop, 200).optJSONArray("stopTimes");
            for (int i = 0; r != null && i < r.length(); i++) { JSONObject x = r.getJSONObject(i), p = x.optJSONObject("place"); if (trip.isEmpty() || !trip.equals(Live.text(x, "tripId")) || p == null) continue; cancelled = x.optBoolean("cancelled") || x.optBoolean("tripCancelled") || p.optBoolean("cancelled"); long real = Live.time(p, "departure"); if (real > 0) at = real; }
        } catch (IOException | JSONException e) { Log.w("VoieLibre", "Dernier départ : " + e.getMessage()); } // l'heure prévue suffit
        long m = Math.round((at - now) / (double) MIN); if (m < 0) return;
        Alerts.show(c, 60_000 + Math.floorMod(Live.text(l, "key").hashCode(), 10_000), cancelled ? "Dernier " + line + " supprimé" : "Dernier " + line + " dans " + m + " min", (cancelled ? "Le départ de " : "Départ à ") + Plan.hour(at) + " de " + Live.text(l, "name") + " vers " + to + (cancelled ? " n’aura pas lieu. Cherchez une autre solution sans attendre." : "."), "stop:" + stop);
    }
}
