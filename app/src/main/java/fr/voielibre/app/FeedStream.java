package fr.voielibre.app;

import android.content.res.AssetManager;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Flux GPS d'un réseau de www/gps.json, et d'aucun autre. La connexion s'ouvre à la première lecture, hors du fil du navigateur. */
final class FeedStream extends InputStream {
    private static final int MAX = 8_000_000;
    private final AssetManager assets;
    private final String feed;
    private HttpURLConnection connection;
    private InputStream in;
    private int total;

    FeedStream(AssetManager assets, String feed) { this.assets = assets; this.feed = feed; }

    static String address(AssetManager assets, String feed) throws IOException {
        try (InputStream s = assets.open("www/gps.json")) {
            ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] b = new byte[8192];
            for (int n; (n = s.read(b)) > 0; ) o.write(b, 0, n);
            String url = new JSONObject(new String(o.toByteArray(), StandardCharsets.UTF_8)).getString(feed);
            if (!url.startsWith("https://")) throw new IOException("Adresse refusée");
            return url;
        } catch (JSONException e) { throw new IOException("Réseau inconnu", e); }
    }
    private InputStream open() throws IOException {
        if (in != null) return in;
        connection = (HttpURLConnection) new URL(address(assets, feed)).openConnection();
        connection.setConnectTimeout(8000); connection.setReadTimeout(10_000); connection.setRequestProperty("User-Agent", "VoieLibre-Android");
        if (connection.getResponseCode() != 200) throw new IOException("GPS " + connection.getResponseCode());
        return in = connection.getInputStream();
    }
    @Override public int read() throws IOException { byte[] b = new byte[1]; return read(b, 0, 1) < 0 ? -1 : b[0] & 255; }
    @Override public int read(byte[] b, int off, int len) throws IOException {
        int n = open().read(b, off, len); if (n > 0 && (total += n) > MAX) throw new IOException("Flux trop gros"); return n;
    }
    @Override public void close() throws IOException { if (in != null) in.close(); if (connection != null) connection.disconnect(); }
}
