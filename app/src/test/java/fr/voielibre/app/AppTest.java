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

    @Test public void updatesOnlyToNewerValidVersions() throws Exception {
        String sha = "ab".repeat(32), json = "{\"versionCode\":3,\"versionName\":\"1.2\",\"sha256\":\"" + sha + "\"}";
        assertEquals("1.2", Updater.Release.newer(json, 2).name);
        assertNull(Updater.Release.newer(json, 3)); assertNull(Updater.Release.newer(json, 4));
        assertThrows(org.json.JSONException.class, () -> Updater.Release.newer(json.replace(sha, "x"), 2));
        assertThrows(org.json.JSONException.class, () -> Updater.Release.newer("<html>", 2));
        assertEquals("00ff", Updater.hex(new byte[]{0, -1}));
    }
    @Test public void gpsFeedsLimitedToBundledList() throws Exception {
        android.content.res.AssetManager a = RuntimeEnvironment.getApplication().getAssets();
        assertTrue(FeedStream.address(a, "fr-ametis").startsWith("https://"));
        assertThrows(java.io.IOException.class, () -> FeedStream.address(a, "https://exemple.fr/"));
        assertThrows(java.io.IOException.class, () -> new FeedStream(a, "inconnu").read());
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
