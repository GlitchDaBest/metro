package fr.voielibre.app;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Décide quand prévenir de descendre. Le GPS prime s'il est frais et précis, sinon l'horaire (métro). */
final class RideTracker {
    static final class Ride {
        String line, stop;
        double lat, lon, prevLat, prevLon;
        long prevAt, departure, arrival;
        String key() { return line + "|" + stop; }
    }

    private final List<Ride> rides = new ArrayList<>();
    private final Set<String> alerted = new HashSet<>();
    private int index;
    long arrival;
    String dest = "";
    boolean voice = true;

    /** Remplace le plan (nouvel horaire, étape suivante) sans répéter une alerte déjà donnée. */
    void load(String json) throws JSONException {
        JSONObject o = new JSONObject(json);
        JSONArray a = o.getJSONArray("rides");
        List<Ride> fresh = new ArrayList<>();
        for (int i = 0; i < a.length(); i++) {
            JSONObject r = a.getJSONObject(i);
            Ride x = new Ride();
            x.line = r.getString("line"); x.stop = r.getString("stop");
            x.lat = r.getDouble("lat"); x.lon = r.getDouble("lon");
            x.prevLat = r.getDouble("prevLat"); x.prevLon = r.getDouble("prevLon");
            x.departure = r.getLong("departure"); x.arrival = r.getLong("arrival");
            x.prevAt = r.optLong("prevAt", x.arrival - 90_000);
            fresh.add(x);
        }
        rides.clear(); rides.addAll(fresh); index = 0;
        arrival = o.getLong("arrival"); dest = o.optString("dest"); voice = o.optBoolean("voice", true);
    }

    Ride current() { return index < rides.size() ? rides.get(index) : null; }
    boolean finished(long now) { return current() == null || now > arrival + 20 * 60_000; }

    /** Renvoie le trajet dont il faut descendre maintenant, ou null. position : {lat, lon} ou null. */
    Ride update(long now, double[] position) {
        Ride r = current();
        if (r == null || now < r.departure) return null;
        double toStop = position == null ? Double.NaN : distance(position[0], position[1], r.lat, r.lon);
        boolean due = position == null
            ? now >= Math.max(r.prevAt, r.departure + 15_000)
            : toStop <= distance(r.prevLat, r.prevLon, r.lat, r.lon) || distance(position[0], position[1], r.prevLat, r.prevLon) < 150;
        Ride alert = due && alerted.add(r.key()) ? r : null;
        boolean out = position == null ? now > r.arrival + 60_000 : alerted.contains(r.key()) && toStop < 80 && now > r.arrival - 120_000;
        if (out || now > r.arrival + 15 * 60_000) index++;
        return alert;
    }

    static double distance(double aLat, double aLon, double bLat, double bLon) {
        double k = Math.PI / 180, x = (bLon - aLon) * k * Math.cos((aLat + bLat) / 2 * k), y = (bLat - aLat) * k;
        return Math.sqrt(x * x + y * y) * 6_371_000;
    }
}
