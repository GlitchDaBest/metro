package fr.voielibre.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.text.Html;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Passages et perturbations pour le widget et l'alerte du matin, sans ouvrir l'interface. Mêmes règles que www/data.js. */
final class Live {
    static String api = "https://api.transitous.org/api/"; // remplacée dans les tests
    private static final String IDFM = "fr-reseau-urbain-et-interurbain-dile-de-france-mobilites_";
    private static final Pattern TRAIN = Pattern.compile("^(TER|TGV|OUIGO|INTERCIT[EÉ]S|NOMAD|TRAIN)\\b.*\\d{2,}", Pattern.CASE_INSENSITIVE);
    private static final Pattern TITLE = Pattern.compile("^(?:métro|metro|rer|bus|tram(?:way)?|ligne|train|transilien|noctilien|car)s?\\s+([a-z]?\\d+[a-z]*|[a-z]\\b)", Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    private static final Pattern CUT = Pattern.compile("interrompu|interruption", Pattern.CASE_INSENSITIVE), SLOW = Pattern.compile("perturb|ralenti|retard", Pattern.CASE_INSENSITIVE);

    private Live() {}

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("voielibre", Context.MODE_PRIVATE); }
    /** Copie des favoris et du réglage de l'alerte, envoyée par l'interface. */
    static JSONObject favorites(Context c) {
        try { return new JSONObject(prefs(c).getString("favoris", "{}")); } catch (JSONException e) { return new JSONObject(); }
    }
    static List<JSONObject> list(JSONObject o, String key) {
        List<JSONObject> out = new ArrayList<>(); JSONArray a = o.optJSONArray(key);
        for (int i = 0; a != null && i < a.length(); i++) if (a.optJSONObject(i) != null) out.add(a.optJSONObject(i));
        return out;
    }

    static JSONObject stop(String id, int count) throws IOException, JSONException { return stop(id, count, ""); }
    static JSONObject stop(String id, int count, String more) throws IOException, JSONException {
        String q = id.startsWith("@") ? "center=" + enc(id.substring(1)) + "&radius=300&mode=REGIONAL_RAIL,SUBURBAN,REGIONAL_FAST_RAIL,LONG_DISTANCE,HIGHSPEED_RAIL,NIGHT_RAIL" : "stopId=" + enc(id);
        return get("v5/stoptimes?" + q + "&n=" + count + "&language=fr" + more);
    }
    static JSONObject get(String path) throws IOException, JSONException {
        HttpURLConnection h = (HttpURLConnection) new URL(api + path).openConnection();
        h.setConnectTimeout(8000); h.setReadTimeout(10_000); h.setRequestProperty("User-Agent", "VoieLibre-Android");
        try {
            if (h.getResponseCode() != 200) throw new IOException("Transitous " + h.getResponseCode());
            ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] b = new byte[16384];
            try (InputStream in = h.getInputStream()) { for (int n; (n = in.read(b)) > 0; ) { o.write(b, 0, n); if (o.size() > 8_000_000) throw new IOException("Réponse trop grosse"); } }
            return new JSONObject(o.toString("UTF-8"));
        } finally { h.disconnect(); }
    }
    static String enc(String s) throws IOException { return URLEncoder.encode(s, "UTF-8"); }
    /** Chaîne JSON, vide si absente ou nulle (optString rendrait « null »). */
    static String text(JSONObject o, String key) { return o == null || o.isNull(key) ? "" : o.optString(key); }
    static long time(JSONObject o, String key) {
        String s = text(o, key); if (s.isEmpty()) return 0;
        try { return OffsetDateTime.parse(s).toInstant().toEpochMilli(); } catch (DateTimeParseException e) { return 0; }
    }

    /** Prochains passages : { code, color, text, round, to, at, live }, triés, sans les suppressions ni les terminus. */
    static JSONArray departures(JSONObject reply) throws JSONException {
        JSONArray rows = reply.optJSONArray("stopTimes"); List<JSONObject> out = new ArrayList<>();
        for (int i = 0; rows != null && i < rows.length(); i++) {
            JSONObject x = rows.getJSONObject(i), p = x.optJSONObject("place"); if (p == null) continue;
            long at = time(p, "departure");
            if (at == 0 || "NOT_ALLOWED".equals(text(p, "pickupType")) || x.optBoolean("cancelled") || x.optBoolean("tripCancelled") || p.optBoolean("cancelled")) continue;
            String route = text(x, "routeId"), head = text(x, "headsign"), last = text(x.optJSONObject("tripTo"), "name"), mode = text(x, "mode");
            if (head.matches("[\\d\\s]*") && !last.isEmpty()) head = last; String to = route.startsWith(IDFM) ? (last.isEmpty() ? head : last) : (head.isEmpty() ? last : head);
            out.add(new JSONObject().put("code", code(x)).put("color", color(x, "routeColor", 0xFF4B5563)).put("text", color(x, "routeTextColor", 0xFFFFFFFF)).put("round", "SUBWAY".equals(mode)).put("to", to).put("at", at).put("live", x.optBoolean("realTime")));
        }
        out.sort((a, b) -> Long.compare(a.optLong("at"), b.optLong("at"))); return new JSONArray(out);
    }
    static String code(JSONObject x) {
        String s = text(x, "displayName"); if (s.isEmpty()) s = text(x, "routeShortName");
        Matcher m = TRAIN.matcher(s); return m.find() ? m.group(1) : s.isEmpty() ? "?" : s;
    }
    private static int color(JSONObject x, String key, int fallback) {
        String s = text(x, key); return s.matches("[0-9a-fA-F]{6}") ? 0xFF000000 | Integer.parseInt(s, 16) : fallback;
    }

    /** Perturbations en cours des lignes suivies : nom de la ligne -> titre de la plus grave. */
    static Map<String, String> troubles(JSONObject reply, List<JSONObject> lines, long now) {
        Map<String, String> out = new LinkedHashMap<>(); Map<String, Integer> rank = new LinkedHashMap<>();
        JSONArray rows = reply.optJSONArray("stopTimes");
        for (JSONObject line : lines) for (int i = 0; rows != null && i < rows.length(); i++) {
            JSONObject x = rows.optJSONObject(i); if (x == null || !same(x, line)) continue;
            JSONObject p = x.optJSONObject("place");
            for (JSONArray list : new JSONArray[]{x.optJSONArray("alerts"), p == null ? null : p.optJSONArray("alerts")}) for (int k = 0; list != null && k < list.length(); k++) {
                JSONObject a = list.optJSONObject(k); if (a == null || !active(a, now)) continue;
                String title = Html.fromHtml(text(a, "headerText"), Html.FROM_HTML_MODE_LEGACY).toString().trim(); int r = severity(a, title);
                Matcher m = TITLE.matcher(title); if (r == 0 || m.find() && !m.group(1).equalsIgnoreCase(text(line, "code"))) continue;
                String name = text(line, "name"); if (r > rank.getOrDefault(name, 0)) { rank.put(name, r); out.put(name, title); }
            }
        }
        return out;
    }
    private static boolean same(JSONObject x, JSONObject line) {
        String id = text(line, "id"), route = text(x, "routeId");
        return route.equals(id) || route.equals(IDFM + "IDFM:" + id) || !route.startsWith(IDFM) && code(x).equalsIgnoreCase(text(line, "code"));
    }
    static boolean active(JSONObject a, long now) {
        JSONArray p = a.optJSONArray("impactPeriod"); if (p == null || p.length() == 0) p = a.optJSONArray("communicationPeriod");
        if (p == null || p.length() == 0) return true;
        for (int i = 0; i < p.length(); i++) { JSONObject o = p.optJSONObject(i); long end = time(o, "end"); if (time(o, "start") <= now && (end == 0 || end >= now)) return true; }
        return false;
    }
    /** 2 : interruption, 1 : perturbation, 0 : simple information, ascenseur ou arrêt isolé. */
    static int severity(JSONObject a, String title) {
        String effect = text(a, "effect"); boolean cut = CUT.matcher(title).find();
        if (effect.equals("ACCESSIBILITY_ISSUE") || title.toLowerCase(java.util.Locale.FRANCE).contains("non desservi") && !cut) return 0;
        if (effect.equals("NO_SERVICE") || cut) return 2;
        return effect.matches("SIGNIFICANT_DELAYS|REDUCED_SERVICE|MODIFIED_SERVICE|DETOUR|STOP_MOVED") || SLOW.matcher(title).find() ? 1 : 0;
    }
}
