package fr.voielibre.app;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

/** Mises à jour par notre API (cloudflare/worker.js), ou directement par les « Releases » GitHub si elle ne répond pas. Android n'accepte de toute façon qu'un APK signé par la même clé. */
final class Updater {
    static final String DOWNLOADS = "https://github.com/GlitchDaBest/metro/releases/download/";
    static String server = "https://metro.enzons35000.workers.dev/"; // adresse de notre API, terminée par « / ». Vide : GitHub seul
    static String api = "https://api.github.com/repos/GlitchDaBest/metro/releases?per_page=10"; // remplacée dans les tests
    private static final String RESULT = "fr.voielibre.app.INSTALLATION";
    private static final int MAX = 100_000_000;
    private final Activity activity;
    private final Consumer<JSONObject> listener;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile Release release;
    private volatile boolean waitingPermission;
    private volatile boolean installing;

    /** Une version publiée, telle que la décrit notre API ou celle de GitHub. */
    static final class Release {
        final String name, notes, date, url, sha256; final long size;
        private Release(String name, JSONObject o, JSONObject apk) throws JSONException {
            this.name = name; notes = o.isNull("body") ? "" : o.optString("body"); date = o.optString("published_at"); url = apk.getString("browser_download_url"); size = apk.optLong("size");
            String d = apk.isNull("digest") ? "" : apk.optString("digest").toLowerCase(Locale.ROOT); sha256 = d.matches("sha256:[0-9a-f]{64}") ? d.substring(7) : null;
        }
        private Release(JSONObject o) throws JSONException {
            name = o.getString("version"); notes = o.optString("notes"); date = o.optString("date"); size = o.getLong("size"); sha256 = o.getString("sha256");
            if (!name.matches("\\d{1,4}(\\.\\d{1,4}){1,3}") || !sha256.matches("[0-9a-f]{64}")) throw new JSONException("Version inattendue");
            url = DOWNLOADS + "v" + name + "/voie-libre.apk"; // adresse reconstruite ici, jamais celle qu'on nous envoie
        }
        static Release fromServer(String json) throws JSONException { return new Release(new JSONObject(json)); }
        /** La plus récente des versions publiées avec un APK, ou null. Brouillons, essais et fichiers venus d'ailleurs sont ignorés. */
        static Release latest(String json) throws JSONException {
            JSONArray all = new JSONArray(json); Release best = null;
            for (int i = 0; i < all.length(); i++) {
                JSONObject o = all.getJSONObject(i); String name = o.optString("tag_name").replaceFirst("^[vV]", "");
                if (o.optBoolean("draft") || o.optBoolean("prerelease") || !name.matches("\\d{1,4}(\\.\\d{1,4}){0,3}") || best != null && compare(name, best.name) <= 0) continue;
                JSONArray files = o.optJSONArray("assets");
                for (int k = 0; files != null && k < files.length(); k++) {
                    JSONObject f = files.getJSONObject(k);
                    if (f.optString("name").endsWith(".apk") && f.optString("browser_download_url").startsWith(DOWNLOADS)) { best = new Release(name, o, f); break; }
                }
            }
            return best;
        }
        /** Compare 1.10 et 1.9 nombre par nombre. */
        static int compare(String a, String b) {
            String[] x = a.split("\\."), y = b.split("\\.");
            for (int i = 0; i < Math.max(x.length, y.length); i++) { int d = (i < x.length ? Integer.parseInt(x[i]) : 0) - (i < y.length ? Integer.parseInt(y[i]) : 0); if (d != 0) return d; }
            return 0;
        }
    }

    private final BroadcastReceiver receiver = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent i) {
            int status = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
            if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                Intent ask = i.getParcelableExtra(Intent.EXTRA_INTENT);
                if (ask != null) activity.startActivity(ask);
                return;
            }
            installing = false;
            if (status == PackageInstaller.STATUS_FAILURE_ABORTED) tell("available", null);
            else if (status != PackageInstaller.STATUS_SUCCESS) { Log.w("VoieLibre", "Installation : " + i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)); tell("error", "Android a refusé l'installation."); }
        }
    };

    Updater(Activity activity, Consumer<JSONObject> listener) {
        this.activity = activity; this.listener = listener;
        IntentFilter f = new IntentFilter(RESULT);
        if (Build.VERSION.SDK_INT >= 33) activity.registerReceiver(receiver, f, Context.RECEIVER_NOT_EXPORTED);
        else activity.registerReceiver(receiver, f, activity.getPackageName() + ".INTERNE", null);
    }
    void close() { activity.unregisterReceiver(receiver); worker.shutdownNow(); }

    void check() {
        if (installing) return;
        worker.execute(() -> {
            try {
                Release r = latest(); PackageInfo p = installed();
                release = r != null && Release.compare(r.name, p.versionName) > 0 ? r : null;
                tell(release != null ? "available" : r == null ? "none" : "current", null);
            } catch (FileNotFoundException e) { release = null; tell("none", null); // dépôt privé ou sans version publiée
            } catch (IOException e) { tell("offline", null);
            } catch (JSONException | PackageManager.NameNotFoundException | RuntimeException e) { Log.w("VoieLibre", "Version illisible", e); tell("offline", null); }
        });
    }
    private Release latest() throws IOException, JSONException {
        if (!server.isEmpty()) try { return Release.fromServer(text(server + "v1/version")); } catch (IOException | JSONException e) { Log.w("VoieLibre", "API de mise à jour indisponible, on passe par GitHub", e); }
        return Release.latest(text(api));
    }
    private String text(String url) throws IOException { ByteArrayOutputStream o = new ByteArrayOutputStream(); copy(url, o, 2_000_000, null); return new String(o.toByteArray(), StandardCharsets.UTF_8); }
    /** Écrit l'APK et vérifie son empreinte. Notre API d'abord, GitHub en secours. */
    void download(Release r, File apk) throws IOException, NoSuchAlgorithmException {
        if (!server.isEmpty() && r.sha256 != null) try { fetch(server + "v1/apk/" + r.name + ".apk", r, apk); return; } catch (IOException e) { Log.w("VoieLibre", "Téléchargement par GitHub", e); }
        fetch(r.url, r, apk);
    }
    private void fetch(String url, Release r, File apk) throws IOException, NoSuchAlgorithmException {
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        try (OutputStream out = new FileOutputStream(apk)) { copy(url, out, MAX, sha); }
        if (r.sha256 != null && !hex(sha.digest()).equals(r.sha256)) throw new IOException("Fichier incomplet ou modifié");
    }
    private PackageInfo installed() throws PackageManager.NameNotFoundException { return activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0); }

    void install() {
        if (release == null || installing) return;
        if (!activity.getPackageManager().canRequestPackageInstalls()) {
            waitingPermission = true; tell("permission", null);
            activity.runOnUiThread(() -> activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.getPackageName()))));
            return;
        }
        installing = true; Release r = release;
        worker.execute(() -> {
            File apk = new File(activity.getCacheDir(), "mise-a-jour.apk");
            try {
                download(r, apk);
                PackageInfo p = activity.getPackageManager().getPackageArchiveInfo(apk.getPath(), 0);
                if (p == null || !activity.getPackageName().equals(p.packageName) || p.versionCode <= installed().versionCode) throw new IOException("APK inattendu");
                tell("installing", null); commit(apk);
            } catch (IOException | NoSuchAlgorithmException | PackageManager.NameNotFoundException | RuntimeException e) {
                Log.w("VoieLibre", "Mise à jour", e); installing = false; tell("error", "Téléchargement impossible. Réessayez plus tard.");
            } finally { apk.delete(); }
        });
    }
    /** Retour des réglages Android : on reprend si l'autorisation a été donnée. */
    void resume() {
        if (!waitingPermission) return;
        waitingPermission = false;
        if (activity.getPackageManager().canRequestPackageInstalls()) install(); else tell("available", null);
    }

    private void commit(File apk) throws IOException {
        PackageInstaller installer = activity.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(activity.getPackageName());
        if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        int id = installer.createSession(params);
        try (PackageInstaller.Session s = installer.openSession(id)) {
            try (OutputStream out = s.openWrite("base", 0, apk.length()); InputStream in = new FileInputStream(apk)) {
                byte[] b = new byte[65536]; for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
                s.fsync(out);
            }
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            s.commit(PendingIntent.getBroadcast(activity, id, new Intent(RESULT).setPackage(activity.getPackageName()), flags).getIntentSender());
        }
    }

    private void copy(String url, OutputStream out, int max, MessageDigest sha) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(10_000); c.setReadTimeout(20_000); c.setRequestProperty("User-Agent", "VoieLibre-Android");
        try {
            if (c.getResponseCode() == 404) throw new FileNotFoundException(url);
            if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
            int total = 0; int size = c.getContentLength(); int shown = -1; byte[] b = new byte[32768];
            try (InputStream in = c.getInputStream()) {
                for (int n; (n = in.read(b)) > 0; ) {
                    if ((total += n) > max) throw new IOException("Trop gros");
                    out.write(b, 0, n); if (sha == null) continue;
                    sha.update(b, 0, n); int percent = size > 0 ? (int) (100L * total / size) : 0;
                    if (percent / 2 != shown) { shown = percent / 2; tell("downloading", String.valueOf(percent)); }
                }
            }
        } finally { c.disconnect(); }
    }
    private void tell(String state, String detail) {
        Release r = release;
        try { listener.accept(new JSONObject().put("state", state).put("detail", detail).put("version", r == null ? null : r.name).put("notes", r == null ? null : r.notes).put("size", r == null ? null : r.size).put("date", r == null ? null : r.date)); }
        catch (JSONException e) { throw new IllegalStateException(e); }
    }
    static String hex(byte[] b) { StringBuilder s = new StringBuilder(); for (byte x : b) s.append(String.format("%02x", x)); return s.toString(); }
}
