package fr.voielibre.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowAlarmManager;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;

/** « Partez maintenant », dernier départ et widget de trajet, face à un faux serveur Transitous. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = {28, 34})
public class LeaveTest {
    private static final long MIN = 60_000;
    private final Context c = RuntimeEnvironment.getApplication();
    private final String before = Live.api;
    private ServerSocket server;
    private volatile String reply, asked;

    @Before public void serve() throws Exception {
        server = new ServerSocket(0, 9, InetAddress.getByName("127.0.0.1")); Live.api = "http://127.0.0.1:" + server.getLocalPort() + "/";
        Thread t = new Thread(() -> { while (!server.isClosed()) try (Socket s = server.accept()) {
            BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream())); asked = in.readLine(); for (String l; (l = in.readLine()) != null && !l.isEmpty(); ) { }
            byte[] d = (reply == null ? "" : reply).getBytes("UTF-8"); s.getOutputStream().write(("HTTP/1.1 " + (reply == null ? "500 Panne" : "200 OK") + "\r\nConnection: close\r\nContent-Length: " + d.length + "\r\n\r\n").getBytes()); s.getOutputStream().write(d); s.getOutputStream().flush();
        } catch (IOException e) { /* fin du test */ } });
        t.setDaemon(true); t.start();
    }
    @After public void close() throws Exception { Live.api = before; server.close(); }

    /** Mardi 5 janvier 2027, à l'heure du téléphone. */
    private static long at(int h, int m) { return LocalDateTime.of(2027, 1, 5, h, m).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli(); }
    private static String trip(long start, long end, int late, String more) {
        return "{\"startTime\":\"" + Instant.ofEpochMilli(start) + "\",\"endTime\":\"" + Instant.ofEpochMilli(end) + "\",\"legs\":[{\"mode\":\"WALK\"},{\"mode\":\"SUBWAY\",\"routeId\":\"x\",\"displayName\":\"4\",\"realTime\":true,\"from\":{\"name\":\"Odéon\"},\"startTime\":\"" + Instant.ofEpochMilli(start + 5 * MIN) + "\",\"scheduledStartTime\":\"" + Instant.ofEpochMilli(start + (5 - late) * MIN) + "\"" + more + "}]}";
    }
    private static String plans(String... t) { return "{\"itineraries\":[" + String.join(",", t) + "],\"direct\":[]}"; }
    private static JSONObject commute(boolean arr) throws Exception { return new JSONObject("{\"id\":\"k1\",\"on\":true,\"arr\":" + arr + ",\"at\":\"" + (arr ? "09:00" : "18:00") + "\",\"days\":[1,2,3,4,5],\"lead\":10,\"dur\":40,\"q\":\"maxPreTransitTime=480\",\"from\":{\"name\":\"Domicile\",\"lat\":48.85,\"lon\":2.34},\"to\":{\"name\":\"Travail\",\"lat\":48.89,\"lon\":2.3}}"); }
    private void favorites(String json) { Live.prefs(c).edit().putString("favoris", json).commit(); }
    private List<ShadowAlarmManager.ScheduledAlarm> alarms() { return shadowOf(c.getSystemService(AlarmManager.class)).getScheduledAlarms(); }
    private boolean alarm(long time) { for (ShadowAlarmManager.ScheduledAlarm a : alarms()) if (a.triggerAtTime == time) return true; return false; }
    private String shown() { List<Notification> l = shadowOf(c.getSystemService(NotificationManager.class)).getAllNotifications(); if (l.isEmpty()) return ""; assertEquals("toujours une seule notification par trajet", 1, l.size()); return l.get(0).extras.getCharSequence(Notification.EXTRA_TITLE) + " | " + l.get(0).extras.getCharSequence(Notification.EXTRA_TEXT); }

    @Test public void followsTheTripUntilDeparture() throws Exception {
        JSONObject t = commute(true); favorites("{\"commutes\":[" + t + "]}"); long target = at(9, 0);
        Leave.schedule(c, at(6, 0)); assertEquals(1, alarms().size()); assertTrue("40 min de trajet, 10 de préavis, 25 de marge", alarm(at(7, 45)));
        // Le dernier trajet qui arrive à l'heure est retenu ; celui de 8 h 30 est supprimé, celui de 8 h 40 arrive trop tard
        reply = plans(trip(at(8, 5), at(8, 40), 0, ""), trip(at(8, 20), at(8, 58), 3, ""), trip(at(8, 30), at(8, 59), 0, ",\"cancelled\":true"), trip(at(8, 40), at(9, 10), 0, ""));
        Leave.check(c, t, target, 0, 0, at(7, 45)); assertEquals("trop tôt : silence", "", shown()); assertTrue(asked, asked.contains("arriveBy=true") && asked.contains("maxPreTransitTime=480")); assertTrue("nouvelle vérification", alarm(at(8, 0))); assertTrue("et celle de demain", alarm(at(7, 45) + 24 * 60 * MIN));
        Leave.check(c, t, target, 0, 0, at(8, 0)); assertTrue(alarm(at(8, 10)));
        Leave.check(c, t, target, 0, 0, at(8, 10)); assertEquals("Travail : partez dans 10 min | Métro 4 à 08:25 (Odéon), retard 3 min. Arrivée 08:58.", shown()); assertTrue(alarm(at(8, 19)));
        // Le métro prend encore 6 minutes de retard
        reply = plans(trip(at(8, 26), at(9, 0), 9, "")); Leave.check(c, t, target, 1, 0, at(8, 19)); assertTrue(shown(), shown().startsWith("Travail : encore 7 min | ")); assertTrue(alarm(at(8, 25)));
        Leave.check(c, t, target, 2, 0, at(8, 25)); assertTrue(shown(), shown().startsWith("Travail : partez maintenant | "));
    }
    @Test public void saysWhenItWillBeLate() throws Exception {
        JSONObject t = commute(true); reply = plans(trip(at(8, 31), at(9, 12), 0, "")); Leave.check(c, t, at(9, 0), 0, 0, at(8, 30));
        assertEquals("Travail : partez maintenant | Métro 4 à 08:36 (Odéon). Arrivée 09:12. Vous arriverez après 09:00.", shown());
    }
    @Test public void leavesAfterTheGivenHour() throws Exception {
        JSONObject t = commute(false); favorites("{\"commutes\":[" + t + "]}"); Leave.schedule(c, at(12, 0)); assertTrue(alarm(at(17, 40)));
        reply = plans(trip(at(18, 4), at(18, 50), 0, ""), trip(at(18, 9), at(18, 44), 0, "")); Leave.check(c, t, at(18, 0), 0, 0, at(17, 40)); assertTrue("le plus rapide part à 18 h 09", alarm(at(17, 55)));
    }
    @Test public void offlineFallsBackToTheUsualHour() throws Exception {
        JSONObject t = commute(true); favorites("{\"commutes\":[" + t + "]}"); reply = null;
        Leave.check(c, t, at(9, 0), 0, 0, at(7, 45)); assertEquals("", shown()); assertTrue(alarm(at(7, 47)));
        Leave.check(c, t, at(9, 0), 0, 2, at(7, 49)); assertEquals("", shown()); assertTrue("préavis avant l'heure habituelle", alarm(at(8, 10)));
        Leave.check(c, t, at(9, 0), 0, 2, at(8, 14)); assertTrue(shown(), shown().startsWith("Travail : partez vers 08:20 | "));
    }
    @Test public void removedTripsNoLongerRing() throws Exception {
        favorites("{\"commutes\":[" + commute(true) + "],\"lasts\":[{\"key\":\"4|0|2027-01-05\",\"stop\":\"s\",\"name\":\"Odéon\",\"line\":\"Métro 4\",\"to\":\"Bagneux\",\"trip\":\"t1\",\"at\":" + at(23, 50) + "}]}"); Leave.schedule(c, at(6, 0)); assertEquals(2, alarms().size()); assertTrue(alarm(at(23, 20)));
        favorites("{}"); Leave.schedule(c, at(6, 1)); assertEquals(0, alarms().size());
        favorites("{\"commutes\":[" + commute(true) + "]}"); Leave.schedule(c, at(8, 50)); assertTrue("trop tard ce matin : demain", alarm(at(7, 45) + 24 * 60 * MIN)); assertEquals(1, alarms().size());
    }
    @Test public void lastDepartureIsChecked() throws Exception {
        long when = System.currentTimeMillis() + 30 * MIN; JSONObject l = new JSONObject().put("key", "k").put("stop", "s").put("name", "Odéon").put("line", "Métro 4").put("to", "Bagneux").put("trip", "t1").put("at", when);
        reply = "{\"stopTimes\":[{\"tripId\":\"t1\",\"tripCancelled\":true,\"place\":{\"departure\":\"" + Instant.ofEpochMilli(when) + "\"}}]}"; Leave.last(c, l); assertTrue(shown(), shown().startsWith("Dernier Métro 4 supprimé | "));
        reply = null; Leave.last(c, l); assertEquals("Dernier Métro 4 dans 30 min | Départ à " + Plan.hour(when) + " de Odéon vers Bagneux.", shown());
    }
    private static String words(View v) {
        if (v.getVisibility() != View.VISIBLE) return ""; if (v instanceof TextView) return ((TextView) v).getText() + "|";
        StringBuilder b = new StringBuilder(); if (v instanceof ViewGroup) for (int i = 0; i < ((ViewGroup) v).getChildCount(); i++) b.append(words(((ViewGroup) v).getChildAt(i))); return b.toString();
    }
    @Test public void tripWidget() throws Exception {
        AppWidgetManager m = AppWidgetManager.getInstance(c); int id = shadowOf(m).createWidget(TripWidget.class, R.layout.widget_trip); DeparturesWidget.WORK.submit(() -> { }).get(); long n = System.currentTimeMillis();
        TripWidget.refresh(c); assertTrue(words(shadowOf(m).getViewFor(id)).contains("Ajoutez votre domicile"));
        favorites("{\"places\":{\"home\":{\"lat\":48.85,\"lon\":2.34},\"work\":{\"lat\":48.89,\"lon\":2.3}}}"); reply = plans(trip(n + 2 * MIN, n + 32 * MIN, 0, ""), trip(n + 9 * MIN, n + 60 * MIN, 0, ""));
        TripWidget.refresh(c); String t = words(shadowOf(m).getViewFor(id)); assertTrue(t, t.contains("Domicile|Départ " + Plan.hour(n + 2 * MIN) + ", Métro 4, depuis le travail|" + Plan.hour(n + 32 * MIN)) && t.contains("depuis le domicile"));
        Live.prefs(c).edit().putString("position", "48.8501,2.3401").putLong("vue", n).commit(); TripWidget.refresh(c); t = words(shadowOf(m).getViewFor(id)); assertTrue(t, t.contains("Domicile|Vous y êtes|") && t.contains("depuis votre position de "));
        reply = null; TripWidget.refresh(c); t = words(shadowOf(m).getViewFor(id)); assertTrue(t, t.contains("Hors ligne"));
    }
}
