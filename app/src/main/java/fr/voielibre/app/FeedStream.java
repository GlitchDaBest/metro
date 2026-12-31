package fr.voielibre.app;

import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** Flux GPS public d'un réseau. La connexion s'ouvre à la première lecture, hors du fil du navigateur. */
final class FeedStream extends InputStream {
    private static final int MAX = 8_000_000;
    private final String resource;
    private HttpURLConnection connection;
    private InputStream in;
    private int total;

    FeedStream(String resource) { this.resource = resource; }

    /** Seule la redirection officielle de data.gouv.fr est acceptée, désignée par l'identifiant de la ressource. */
    static String address(String resource) throws IOException {
        if (!resource.matches("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")) throw new IOException("Réseau inconnu");
        return "https://www.data.gouv.fr/api/1/datasets/r/" + resource;
    }
    private InputStream open() throws IOException {
        if (in != null) return in;
        connection = (HttpURLConnection) new URL(address(resource)).openConnection();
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
