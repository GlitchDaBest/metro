package fr.voielibre.app;

import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Intent;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

import java.util.Map;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = {28, 34})
public class AppTest {
    static final long T = 1_800_000_000_000L;
    static String plan(long now) {
        return "{\"dest\":\"Denfert\",\"arrival\":" + (now + 900_000) + ",\"voice\":true,\"rides\":["
            + "{\"line\":\"Métro 4\",\"stop\":\"Odéon\",\"lat\":48.852,\"lon\":2.339,\"prevLat\":48.8535,\"prevLon\":2.344,\"prevAt\":" + (now + 240_000) + ",\"departure\":" + now + ",\"arrival\":" + (now + 300_000) + "},"
            + "{\"line\":\"Métro 10\",\"stop\":\"Jussieu\",\"lat\":48.846,\"lon\":2.355,\"prevLat\":48.8467,\"prevLon\":2.3522,\"prevAt\":" + (now + 700_000) + ",\"departure\":" + (now + 420_000) + ",\"arrival\":" + (now + 780_000) + "}]}";
    }

    @Test public void alertsByTimetableUnderground() throws Exception {
        RideTracker t = new RideTracker(); t.load(plan(T));
        assertNull(t.update(T + 100_000, null));
        assertEquals("Odéon", t.update(T + 240_000, null).stop);
        assertNull("une seule fois", t.update(T + 250_000, null));
        t.load(plan(T)); assertNull("pas de répétition après mise à jour", t.update(T + 260_000, null));
        t.update(T + 361_000, null); assertEquals("Jussieu", t.current().stop);
        assertEquals("Jussieu", t.update(T + 700_000, null).stop);
        t.update(T + 841_000, null); assertTrue(t.finished(T + 841_000));
    }
    @Test public void gpsWinsOverTimetable() throws Exception {
        RideTracker t = new RideTracker(); t.load(plan(T));
        assertNull("rame en retard : encore loin", t.update(T + 260_000, new double[]{48.88, 2.355}));
        assertEquals("Odéon", t.update(T + 400_000, new double[]{48.8534, 2.3441}).stop);
    }
    @Test public void servesBundledPagesOnly() throws Exception {
        MainActivity a = Robolectric.buildActivity(MainActivity.class).setup().get();
        MainActivity.Client c = a.new Client(); WebView w = new WebView(a);
        assertEquals("text/html", c.shouldInterceptRequest(w, get("https://" + MainActivity.HOST + "/www/index.html")).getMimeType());
        assertEquals("text/javascript", c.shouldInterceptRequest(w, get("https://" + MainActivity.HOST + "/www/app.js")).getMimeType());
        assertEquals(404, c.shouldInterceptRequest(w, get("https://" + MainActivity.HOST + "/www/absent.js")).getStatusCode());
        assertNull(c.shouldInterceptRequest(w, get("https://api.transitous.org/api/x")));
        assertFalse(c.shouldOverrideUrlLoading(w, get("https://" + MainActivity.HOST + "/www/index.html")));
        assertTrue(c.shouldOverrideUrlLoading(w, get("https://transitous.org/sources")));
    }
    @Test public void rideNeedsLocationThenNotifies() {
        MainActivity a = Robolectric.buildActivity(MainActivity.class).setup().get(); MainActivity.Bridge b = a.new Bridge();
        long now = System.currentTimeMillis();
        assertFalse(b.startRide(plan(now)));
        shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION);
        assertTrue(b.startRide(plan(now - 250_000)));
        Intent i = shadowOf(RuntimeEnvironment.getApplication()).getNextStartedService(); assertNotNull(i);
        Robolectric.buildService(RideService.class, i).create().startCommand(0, 1);
        NotificationManager m = a.getSystemService(NotificationManager.class);
        assertEquals("trajet + descente", 2, shadowOf(m).size());
    }

    static String release(String tag, String url, String more) {
        return "{\"tag_name\":\"" + tag + "\",\"body\":null,\"published_at\":\"2027-01-01T10:00:00Z\"" + more + ",\"assets\":[{\"name\":\"notes.txt\",\"browser_download_url\":\"x\"},{\"name\":\"voie-libre.apk\",\"size\":1200,\"digest\":\"sha256:" + "ab".repeat(32) + "\",\"browser_download_url\":\"" + url + "\"}]}";
    }
    @Test public void picksNewestPublishedRelease() throws Exception {
        String ok = Updater.DOWNLOADS + "v/voie-libre.apk";
        Updater.Release r = Updater.Release.latest("[" + release("v1.9", ok, "") + "," + release("v1.10", ok, "") + "," + release("v2.0", ok, ",\"draft\":true") + "," + release("v3.0", "https://exemple.fr/a.apk", "") + "," + release("nightly", ok, "") + "]");
        assertEquals("1.10", r.name); assertEquals("ab".repeat(32), r.sha256); assertEquals("", r.notes); assertEquals(1200, r.size);
        assertNull(Updater.Release.latest("[]")); assertThrows(org.json.JSONException.class, () -> Updater.Release.latest("<html>"));
        assertTrue(Updater.Release.compare("1.6", "1.5") > 0); assertEquals(0, Updater.Release.compare("1.6", "1.6.0")); assertTrue(Updater.Release.compare("1.6", "1.10") < 0);
        assertEquals("00ff", Updater.hex(new byte[]{0, -1}));
    }
    @Test public void checksGithubAndReportsState() throws Exception {
        java.util.concurrent.atomic.AtomicReference<String> body = new java.util.concurrent.atomic.AtomicReference<>();
        java.net.ServerSocket server = new java.net.ServerSocket(0, 5, java.net.InetAddress.getByName("127.0.0.1"));
        Thread t = new Thread(() -> { while (!server.isClosed()) try (java.net.Socket c = server.accept()) {
            java.io.BufferedReader in = new java.io.BufferedReader(new java.io.InputStreamReader(c.getInputStream())); for (String l; (l = in.readLine()) != null && !l.isEmpty(); ) { }
            String b = body.get(); byte[] d = (b == null ? "{}" : b).getBytes(); c.getOutputStream().write(("HTTP/1.1 " + (b == null ? "404 Not Found" : "200 OK") + "\r\nConnection: close\r\nContent-Length: " + d.length + "\r\n\r\n").getBytes()); c.getOutputStream().write(d); c.getOutputStream().flush();
        } catch (java.io.IOException e) { /* fin du test */ } });
        t.setDaemon(true); t.start(); String before = Updater.api; String cloud = Updater.server; Updater.server = ""; Updater.api = "http://127.0.0.1:" + server.getLocalPort() + "/";
        java.util.concurrent.BlockingQueue<org.json.JSONObject> seen = new java.util.concurrent.LinkedBlockingQueue<>();
        Updater u = new Updater(Robolectric.buildActivity(android.app.Activity.class).setup().get(), seen::add);
        try {
            u.check(); assertEquals("none", seen.poll(10, java.util.concurrent.TimeUnit.SECONDS).getString("state"));
            body.set("[" + release("v999.0", Updater.DOWNLOADS + "a.apk", "") + "]"); u.check();
            org.json.JSONObject o = seen.poll(10, java.util.concurrent.TimeUnit.SECONDS); assertEquals("available", o.getString("state")); assertEquals("999.0", o.getString("version")); assertEquals(1200, o.getLong("size"));
            body.set("[" + release("v0.1", Updater.DOWNLOADS + "a.apk", "") + "]"); u.check(); assertEquals("current", seen.poll(10, java.util.concurrent.TimeUnit.SECONDS).getString("state"));
            Updater.api = "http://127.0.0.1:1/"; u.check(); assertEquals("offline", seen.poll(10, java.util.concurrent.TimeUnit.SECONDS).getString("state"));
        } finally { u.close(); Updater.api = before; Updater.server = cloud; server.close(); }
    }
    /** Petit serveur local : adresse demandée → réponse, 404 sinon. */
    static java.net.ServerSocket serve(Map<String, byte[]> files, java.util.List<String> seen) throws java.io.IOException {
        java.net.ServerSocket s = new java.net.ServerSocket(0, 9, java.net.InetAddress.getByName("127.0.0.1"));
        Thread t = new Thread(() -> { while (!s.isClosed()) try (java.net.Socket c = s.accept()) {
            java.io.BufferedReader in = new java.io.BufferedReader(new java.io.InputStreamReader(c.getInputStream())); String path = in.readLine().split(" ")[1]; for (String l; (l = in.readLine()) != null && !l.isEmpty(); ) { }
            seen.add(path); byte[] d = files.get(path); byte[] b = d == null ? new byte[0] : d;
            c.getOutputStream().write(("HTTP/1.1 " + (d == null ? "404 Not Found" : "200 OK") + "\r\nConnection: close\r\nContent-Length: " + b.length + "\r\n\r\n").getBytes()); c.getOutputStream().write(b); c.getOutputStream().flush();
        } catch (java.io.IOException e) { /* fin du test */ } });
        t.setDaemon(true); t.start(); return s;
    }
    @Test public void updateServerFirstThenGithub() throws Exception {
        byte[] apk = "contenu".getBytes(); String sha = Updater.hex(java.security.MessageDigest.getInstance("SHA-256").digest(apk));
        Map<String, byte[]> files = new java.util.concurrent.ConcurrentHashMap<>(); java.util.List<String> asked = new java.util.concurrent.CopyOnWriteArrayList<>(); java.net.ServerSocket s = serve(files, asked);
        String base = "http://127.0.0.1:" + s.getLocalPort() + "/"; String api = Updater.api; String server = Updater.server; Updater.api = base + "github"; Updater.server = base;
        java.util.concurrent.BlockingQueue<org.json.JSONObject> seen = new java.util.concurrent.LinkedBlockingQueue<>(); Updater u = new Updater(Robolectric.buildActivity(android.app.Activity.class).setup().get(), seen::add);
        String json = "{\"version\":\"999.1\",\"code\":999,\"notes\":\"Mieux\",\"date\":\"\",\"size\":7,\"sha256\":\"" + sha + "\",\"url\":\"https://exemple.fr/a.apk\"}";
        try {
            files.put("/github", ("[" + release("v998.0", Updater.DOWNLOADS + "a.apk", "") + "]").getBytes()); files.put("/v1/version", json.getBytes());
            u.check(); org.json.JSONObject o = seen.poll(10, java.util.concurrent.TimeUnit.SECONDS); assertEquals("999.1", o.getString("version")); assertEquals("Mieux", o.getString("notes")); assertEquals(java.util.List.of("/v1/version"), asked);
            for (String bad : new String[]{"<html>", json.replace(sha, "zz"), json.replace("999.1", "../x")}) { files.put("/v1/version", bad.getBytes()); u.check(); assertEquals("998.0", seen.poll(10, java.util.concurrent.TimeUnit.SECONDS).getString("version")); }
            files.remove("/v1/version"); u.check(); assertEquals("998.0", seen.poll(10, java.util.concurrent.TimeUnit.SECONDS).getString("version"));
            Updater.Release r = Updater.Release.fromServer(json); assertEquals(Updater.DOWNLOADS + "v999.1/voie-libre.apk", r.url);
            java.io.File f = java.io.File.createTempFile("maj", ".apk"); files.put("/v1/apk/999.1.apk", apk); u.download(r, f); assertEquals(7, f.length());
            files.put("/secours.apk", apk); files.put("/v1/apk/999.1.apk", "abîmé".getBytes()); java.lang.reflect.Field url = Updater.Release.class.getDeclaredField("url"); url.setAccessible(true); url.set(r, base + "secours.apk");
            f.delete(); u.download(r, f); assertEquals(7, f.length()); assertEquals("/secours.apk", asked.get(asked.size() - 1)); f.delete();
        } finally { u.close(); Updater.api = api; Updater.server = server; s.close(); }
    }
    @Test public void gpsFeedsLimitedToOfficialCatalogue() throws Exception {
        assertTrue(FeedStream.address("3a40f4e7-3068-43d2-9cd1-7b33cb0c2fe5").startsWith("https://www.data.gouv.fr/"));
        assertThrows(java.io.IOException.class, () -> FeedStream.address("https://exemple.fr/"));
        assertThrows(java.io.IOException.class, () -> new FeedStream("../3a40f4e7").read());
    }

    static WebResourceRequest get(String url) {
        return new WebResourceRequest() {
            public Uri getUrl() { return Uri.parse(url); }
            public boolean isForMainFrame() { return false; }
            public boolean isRedirect() { return false; }
            public boolean hasGesture() { return false; }
            public String getMethod() { return "GET"; }
            public Map<String, String> getRequestHeaders() { return Map.of(); }
        };
    }
}
