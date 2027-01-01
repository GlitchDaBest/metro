package fr.voielibre.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/** « Alerte avant de partir » : à l'heure choisie, regarde si une ligne favorite est perturbée et prévient seulement dans ce cas. */
public final class Morning extends BroadcastReceiver {
    static final String CHECK = "fr.voielibre.app.VERIFIER", TEST = "fr.voielibre.app.ESSAYER", TRY = "essai";

    @Override public void onReceive(Context c, Intent i) {
        String action = i.getAction() == null ? "" : i.getAction(); int attempt = i.getIntExtra(TRY, 0); boolean test = TEST.equals(action);
        if (!test && !CHECK.equals(action)) { schedule(c); DeparturesWidget.update(c); return; } // téléphone redémarré, heure changée ou application mise à jour
        if (!test) { if (!on(c)) return; schedule(c); }
        PendingResult done = goAsync();
        new Thread(() -> { try { check(c, test, attempt); } catch (RuntimeException e) { Log.e("VoieLibre", "Alerte", e); } finally { if (done != null) done.finish(); } }).start();
    }

    static void check(Context c, boolean test, int attempt) {
        Map<String, List<JSONObject>> stops = new LinkedHashMap<>(); int lines = 0;
        for (JSONObject l : Live.list(Live.favorites(c), "lines")) { String s = Live.text(l, "stop"); if (!s.isEmpty() && (stops.containsKey(s) || stops.size() < 8)) { stops.computeIfAbsent(s, k -> new ArrayList<>()).add(l); lines++; } }
        if (stops.isEmpty()) { if (test) Alerts.show(c, "Aucune ligne à surveiller", "Ajoutez une ligne en favori dans Voie Libre."); return; }
        long now = System.currentTimeMillis(); Map<String, String> found = new LinkedHashMap<>(); int failed = 0;
        ExecutorService pool = Executors.newFixedThreadPool(3); List<Future<Map<String, String>>> jobs = new ArrayList<>();
        for (Map.Entry<String, List<JSONObject>> e : stops.entrySet()) jobs.add(pool.submit((Callable<Map<String, String>>) () -> Live.troubles(Live.stop(e.getKey(), 120), e.getValue(), now)));
        long limit = now + 30_000;
        for (Future<Map<String, String>> f : jobs) try { found.putAll(f.get(Math.max(1, limit - System.currentTimeMillis()), TimeUnit.MILLISECONDS)); } catch (Exception e) { failed++; }
        pool.shutdownNow();
        if (!found.isEmpty()) { Alerts.show(c, title(found), text(found), "traffic"); return; }
        if (failed > 0 && !test && attempt < 2) { at(c, now + 4 * 60_000, attempt + 1); return; } // pas de réseau : on réessaie deux fois
        if (failed > 0) Alerts.show(c, "Lignes non vérifiées", "Voie Libre n’a pas pu joindre le service d’info trafic.", "traffic");
        else if (test) Alerts.show(c, "Rien à signaler", lines > 1 ? "Aucune perturbation signalée sur vos " + lines + " lignes favorites." : "Aucune perturbation signalée sur votre ligne favorite.", "traffic");
    }
    static String title(Map<String, String> found) { return found.size() == 1 ? found.keySet().iterator().next() + " : trafic perturbé" : found.size() + " lignes perturbées"; }
    static String text(Map<String, String> found) {
        if (found.size() == 1) return found.values().iterator().next();
        StringBuilder b = new StringBuilder(); for (Map.Entry<String, String> e : found.entrySet()) { if (b.length() > 0) b.append('\n'); b.append(e.getValue().startsWith(e.getKey()) ? "" : e.getKey() + " : ").append(e.getValue()); } return b.toString();
    }

    private static boolean on(Context c) { JSONObject a = Live.favorites(c).optJSONObject("alarm"); return a != null && a.optBoolean("on"); }
    static void schedule(Context c) {
        JSONObject a = Live.favorites(c).optJSONObject("alarm");
        long next = a != null && a.optBoolean("on") ? next(System.currentTimeMillis(), TimeZone.getDefault(), Live.text(a, "at"), a.optJSONArray("days")) : 0;
        if (next > 0) at(c, next, 0); else { PendingIntent p = intent(c, 0); c.getSystemService(AlarmManager.class).cancel(p); }
    }
    private static void at(Context c, long time, int attempt) { c.getSystemService(AlarmManager.class).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, time, intent(c, attempt)); }
    private static PendingIntent intent(Context c, int attempt) {
        return PendingIntent.getBroadcast(c, attempt == 0 ? 10 : 11, new Intent(c, Morning.class).setAction(CHECK).putExtra(TRY, attempt), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
    /** Prochaine échéance. Jours de 1 (lundi) à 7. Renvoie 0 si le réglage est illisible. */
    static long next(long now, TimeZone zone, String at, JSONArray days) {
        if (!at.matches("([01]\\d|2[0-3]):[0-5]\\d") || days == null) return 0;
        boolean[] wanted = new boolean[8]; for (int i = 0; i < days.length(); i++) { int d = days.optInt(i); if (d > 0 && d < 8) wanted[d] = true; }
        Calendar k = Calendar.getInstance(zone); k.setTimeInMillis(now); k.set(Calendar.HOUR_OF_DAY, Integer.parseInt(at.substring(0, 2))); k.set(Calendar.MINUTE, Integer.parseInt(at.substring(3))); k.set(Calendar.SECOND, 0); k.set(Calendar.MILLISECOND, 0);
        for (int i = 0; i < 8; i++, k.add(Calendar.DATE, 1)) { int d = (k.get(Calendar.DAY_OF_WEEK) + 5) % 7 + 1; if (wanted[d] && k.getTimeInMillis() > now) return k.getTimeInMillis(); }
        return 0;
    }
}
