package fr.voielibre.app;

import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;

/** Widget et alerte du matin, face à un faux serveur Transitous. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = {28, 34})
public class LiveTest {
    static final String IDF = "fr-reseau-urbain-et-interurbain-dile-de-france-mobilites_IDFM:";
    private final Context c = RuntimeEnvironment.getApplication();
    private final String before = Live.api;
    private ServerSocket server;
    private volatile String reply;
    private volatile int asked;

    @Before public void serve() throws Exception {
        server = new ServerSocket(0, 9, InetAddress.getByName("127.0.0.1")); Live.api = "http://127.0.0.1:" + server.getLocalPort() + "/";
        Thread t = new Thread(() -> { while (!server.isClosed()) try (Socket s = server.accept()) {
            BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream())); for (String l; (l = in.readLine()) != null && !l.isEmpty(); ) { }
            asked++; byte[] d = (reply == null ? "" : reply).getBytes("UTF-8"); s.getOutputStream().write(("HTTP/1.1 " + (reply == null ? "500 Panne" : "200 OK") + "\r\nConnection: close\r\nContent-Length: " + d.length + "\r\n\r\n").getBytes()); s.getOutputStream().write(d); s.getOutputStream().flush();
        } catch (IOException e) { /* fin du test */ } });
        t.setDaemon(true); t.start();
    }
    @After public void close() throws Exception { Live.api = before; server.close(); }

    static String at(long ms) { return Instant.ofEpochMilli(ms).toString(); }
    static String pass(String route, String code, String to, long when, String more) {
        return "{\"mode\":\"SUBWAY\",\"routeId\":\"" + route + "\",\"displayName\":\"" + code + "\",\"routeColor\":\"a0006e\",\"routeTextColor\":\"ffffff\",\"headsign\":\"" + to + "\",\"tripTo\":null,\"realTime\":true,\"place\":{\"departure\":\"" + at(when) + "\"}" + more + "}";
    }
    static String alert(String title, String effect, String period) { return ",\"alerts\":[{\"headerText\":\"" + title + "\",\"effect\":\"" + effect + "\"" + period + "}]"; }
    static String rows(String... r) { return "{\"stopTimes\":[" + String.join(",", r) + "]}"; }
    void favorites(String json) { Live.prefs(c).edit().putString("favoris", json).commit(); }
    static final String LINES = "{\"stops\":[],\"alarm\":{\"on\":true,\"at\":\"07:30\",\"days\":[1,2,3,4,5]},\"lines\":[{\"id\":\"C01374\",\"code\":\"4\",\"name\":\"Métro 4\",\"stop\":\"a\"},{\"id\":\"fr-star_x\",\"code\":\"C3\",\"name\":\"Bus C3\",\"stop\":\"a\"}]}";

    @Test public void departuresSkipWhatDoesNotLeave() throws Exception {
        long n = System.currentTimeMillis();
        JSONArray d = Live.departures(new JSONObject(rows(pass("x", "B", "Sud", n + 9000, ""), pass("x", "TER 855363", "Nord", n + 1000, ""), pass("x", "4", "Est", n, ",\"cancelled\":true"))));
        assertEquals(2, d.length()); assertEquals("TER", d.getJSONObject(0).getString("code")); assertEquals("Sud", d.getJSONObject(1).getString("to")); assertEquals(0xFFA0006E, d.getJSONObject(0).getInt("color"));
    }
    @Test public void troublesOnlyForFollowedLinesNow() throws Exception {
        long n = System.currentTimeMillis(); List<JSONObject> l = Live.list(new JSONObject(LINES), "lines"); String m4 = IDF + "C01374";
        Map<String, String> t = Live.troubles(new JSONObject(rows(pass(m4, "4", "Sud", n, alert("Métro 4 : trafic perturbé", "OTHER_EFFECT", "")), pass(m4, "4", "Nord", n, alert("<b>Métro 4</b> : trafic interrompu", "NO_SERVICE", "")), pass("fr-star_autre", "C3", "Gare", n, alert("Déviation", "DETOUR", "")), pass(IDF + "C01371", "1", "Est", n, alert("Trafic interrompu", "NO_SERVICE", "")))), l, n);
        assertEquals("{Métro 4=Métro 4 : trafic interrompu, Bus C3=Déviation}", t.toString());
        String later = ",\"impactPeriod\":[{\"start\":\"" + at(n + 3600_000) + "\"}]";
        for (String a : new String[]{alert("Trafic interrompu", "NO_SERVICE", later), alert("Ascenseur en panne", "ACCESSIBILITY_ISSUE", ""), alert("Métro 6 : trafic interrompu", "NO_SERVICE", ""), alert("Arrêt Odéon non desservi", "MODIFIED_SERVICE", ""), alert("Info", "OTHER_EFFECT", "")})
            assertTrue(a, Live.troubles(new JSONObject(rows(pass(m4, "4", "Sud", n, a))), l, n).isEmpty());
    }
    @Test public void nextMorning() throws Exception {
        TimeZone z = TimeZone.getTimeZone("Europe/Paris"); JSONArray week = new JSONArray("[1,2,3,4,5]"); long friday = Instant.parse("2027-01-01T05:00:00Z").toEpochMilli(); // 6 h à Paris
        assertEquals(Instant.parse("2027-01-01T06:30:00Z").toEpochMilli(), Morning.next(friday, z, "07:30", week));
        assertEquals("vendredi passé, donc lundi", Instant.parse("2027-01-04T06:30:00Z").toEpochMilli(), Morning.next(friday + 2 * 3600_000, z, "07:30", week));
        assertEquals("heure d'été", Instant.parse("2027-03-28T05:30:00Z").toEpochMilli(), Morning.next(Instant.parse("2027-03-27T12:00:00Z").toEpochMilli(), z, "07:30", new JSONArray("[7]")));
        assertEquals(0, Morning.next(friday, z, "7h30", week)); assertEquals(0, Morning.next(friday, z, "07:30", new JSONArray()));
    }
    private int shown() { return shadowOf(c.getSystemService(NotificationManager.class)).size(); }
    @Test public void morningSpeaksOnlyWhenNeeded() throws Exception {
        long n = System.currentTimeMillis(); favorites(LINES); Morning.schedule(c); AlarmManager m = c.getSystemService(AlarmManager.class); assertEquals(1, shadowOf(m).getScheduledAlarms().size());
        reply = rows(pass(IDF + "C01374", "4", "Sud", n, "")); Morning.check(c, false, 0); assertEquals("tout va bien : silence", 0, shown()); assertEquals("un seul arrêt, une seule demande", 1, asked);
        Morning.check(c, true, 0); assertEquals(1, shown());
        reply = null; Morning.check(c, false, 0); assertEquals("panne : on réessaie sans déranger", 1, shown()); assertEquals(2, shadowOf(m).getScheduledAlarms().size());
        Morning.check(c, false, 2); assertEquals("toujours en panne : on le dit", 2, shown());
        reply = rows(pass(IDF + "C01374", "4", "Sud", n, alert("Trafic interrompu", "NO_SERVICE", ""))); Morning.check(c, false, 0); assertEquals(3, shown());
        boolean found = false; for (Notification x : shadowOf(c.getSystemService(NotificationManager.class)).getAllNotifications()) found |= "Métro 4 : trafic perturbé".contentEquals(x.extras.getCharSequence(Notification.EXTRA_TITLE)); assertTrue(found);
        favorites(LINES.replace("\"on\":true", "\"on\":false")); Morning.schedule(c); assertEquals("alerte coupée", 1, shadowOf(m).getScheduledAlarms().size());
    }
    private static String words(View v) {
        if (v.getVisibility() != View.VISIBLE) return ""; if (v instanceof TextView) return ((TextView) v).getText() + "|";
        StringBuilder b = new StringBuilder(); if (v instanceof ViewGroup) for (int i = 0; i < ((ViewGroup) v).getChildCount(); i++) b.append(words(((ViewGroup) v).getChildAt(i))); return b.toString();
    }
    @Test public void widgetShowsDeparturesEvenOffline() throws Exception {
        AppWidgetManager m = AppWidgetManager.getInstance(c); int id = shadowOf(m).createWidget(DeparturesWidget.class, R.layout.widget); DeparturesWidget.WORK.submit(() -> { }).get(); long n = System.currentTimeMillis();
        DeparturesWidget.refresh(c, false); assertTrue(words(shadowOf(m).getViewFor(id)).contains("Ajoutez un arrêt en favori"));
        favorites("{\"stops\":[{\"id\":\"s1\",\"name\":\"Odéon\"},{\"id\":\"s2\",\"name\":\"Gare\"}]}");
        reply = rows(pass("x", "4", "Bagneux", n + 120_000, ""), pass("x", "4", "Bagneux", n + 360_000, ""), pass("x", "10", "Austerlitz", n + 200_000, ""));
        DeparturesWidget.refresh(c, false); String t = words(shadowOf(m).getViewFor(id));
        assertTrue(t, t.startsWith("Odéon|Mis à jour à ")); assertTrue(t, t.contains("Bagneux|")); assertTrue(t, t.contains("Austerlitz|")); int once = asked;
        DeparturesWidget.refresh(c, false); assertEquals("encore frais : aucune demande", once, asked);
        reply = null; DeparturesWidget.refresh(c, true); t = words(shadowOf(m).getViewFor(id)); assertTrue(t, t.contains("Hors ligne, données de ") && t.contains("Bagneux|"));
        Live.prefs(c).edit().putInt("widget" + id, 1).commit(); DeparturesWidget.refresh(c, false); t = words(shadowOf(m).getViewFor(id)); assertTrue(t, t.startsWith("Gare|Service injoignable|"));
    }
    @Test public void opensTheRequestedScreenOnce() {
        MainActivity a = Robolectric.buildActivity(MainActivity.class, new Intent().putExtra(MainActivity.TARGET, "stop:s1")).setup().get(); MainActivity.Bridge b = a.new Bridge();
        assertEquals("stop:s1", b.opened()); assertEquals("", b.opened());
        b.setFavorites(LINES); assertEquals(2, Live.list(Live.favorites(a), "lines").size());
    }
}
