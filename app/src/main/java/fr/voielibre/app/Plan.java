package fr.voielibre.app;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.text.SimpleDateFormat;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/** Un trajet calculé par Transitous, réduit à ce que disent l'alerte de départ et le widget. */
final class Plan {
    long start, end;
    /** Lignes prises dans l'ordre, « Métro 4, RER B », vide si tout se fait à pied. */
    String lines = "", first = "", stop = "";
    long board; int delay;

    static String hour(long t) { return new SimpleDateFormat("HH:mm", Locale.FRANCE).format(new Date(t)); }

    /** Itinéraires sans passage supprimé. extra : options choisies dans l'application, déjà encodées. */
    static List<Plan> search(JSONObject from, JSONObject to, long time, boolean arriveBy, String extra) throws IOException, JSONException {
        String more = extra.matches("[A-Za-z0-9_=&,%.-]{1,600}") ? "&" + extra : "";
        JSONObject r = Live.get("v5/plan?fromPlace=" + spot(from) + "&toPlace=" + spot(to) + "&time=" + Instant.ofEpochMilli(time) + (arriveBy ? "&arriveBy=true" : "") + "&numItineraries=5&language=fr" + more);
        List<Plan> out = new ArrayList<>();
        for (String k : new String[]{"itineraries", "direct"}) { JSONArray a = r.optJSONArray(k); for (int i = 0; a != null && i < a.length(); i++) { Plan p = read(a.getJSONObject(i)); if (p != null && ("itineraries".equals(k) || p.end - p.start < 45 * 60_000)) out.add(p); } }
        return out;
    }
    private static String spot(JSONObject p) throws JSONException { return p.getDouble("lat") + "," + p.getDouble("lon"); }

    static Plan read(JSONObject it) {
        Plan p = new Plan(); p.start = Live.time(it, "startTime"); p.end = Live.time(it, "endTime"); JSONArray legs = it.optJSONArray("legs"); StringBuilder names = new StringBuilder();
        if (p.start == 0 || p.end == 0 || legs == null) return null;
        for (int i = 0; i < legs.length(); i++) {
            JSONObject l = legs.optJSONObject(i); if (l == null || Live.text(l, "routeId").isEmpty() && Live.text(l, "tripId").isEmpty()) continue;
            if (l.optBoolean("cancelled")) return null;
            String n = name(l); if (names.length() > 0) names.append(", "); names.append(n);
            if (p.first.isEmpty()) { p.first = n; p.stop = Live.text(l.optJSONObject("from"), "name"); p.board = Live.time(l, "startTime"); long aimed = Live.time(l, "scheduledStartTime"); p.delay = l.optBoolean("realTime") && aimed > 0 ? Math.round((p.board - aimed) / 60_000f) : 0; }
        }
        p.lines = names.toString(); return p;
    }
    /** Même vocabulaire que lineName() dans www/core.js. */
    static String name(JSONObject leg) {
        String code = Live.code(leg), kind;
        switch (Live.text(leg, "mode")) {
            case "SUBWAY": kind = "Métro"; break;
            case "TRAM": kind = "Tram"; break;
            case "BUS": kind = "Bus"; break;
            case "COACH": kind = "Car"; break;
            case "FERRY": kind = "Bateau"; break;
            case "FUNICULAR": case "AERIAL_LIFT": kind = "Câble"; break;
            default: kind = code.matches("[A-E]") && Live.text(leg, "routeId").contains("IDFM") ? "RER" : code.matches("TER|TGV|OUIGO|(?i)intercit[eé]s|TRAIN") ? "" : "Train";
        }
        return (kind + " " + code).trim();
    }
    String details() { return first.isEmpty() ? "À pied, arrivée " + hour(end) + "." : first + " à " + hour(board) + " (" + stop + ")" + (delay > 1 ? ", retard " + delay + " min" : "") + ". Arrivée " + hour(end) + "."; }
}
