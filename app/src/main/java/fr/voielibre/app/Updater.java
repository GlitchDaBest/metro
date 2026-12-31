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

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

/** Mises à jour depuis les « Releases » GitHub du projet. Android n'accepte de toute façon qu'un APK signé par la même clé. */
final class Updater {
    static final String BASE = "https://github.com/GlitchDaBest/metro/releases/latest/download/";
    private static final String RESULT = "fr.voielibre.app.INSTALLATION";
    private static final int MAX = 100_000_000;
    private final Activity activity;
    private final Consumer<JSONObject> listener;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile Release release;
    private volatile boolean waitingPermission;
    private volatile boolean installing;

    static final class Release {
        final int code; final String name, notes, sha256;
        private Release(JSONObject o) throws JSONException {
            code = o.getInt("versionCode"); name = o.getString("versionName"); notes = o.optString("notes"); sha256 = o.getString("sha256").toLowerCase();
            if (!sha256.matches("[0-9a-f]{64}")) throw new JSONException("Empreinte invalide");
        }
        /** Renvoie la version publiée si elle est plus récente, sinon null. */
        static Release newer(String json, int installed) throws JSONException { Release r = new Release(new JSONObject(json)); return r.code > installed ? r : null; }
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
        worker.execute(() -> {
            try {
                ByteArrayOutputStream o = new ByteArrayOutputStream(); copy(BASE + "version.json", o, 100_000, null);
                PackageInfo p = activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0);
                release = Release.newer(new String(o.toByteArray(), StandardCharsets.UTF_8), p.versionCode);
                tell(release == null ? "current" : "available", null);
            } catch (IOException e) { tell("offline", null);
            } catch (JSONException | PackageManager.NameNotFoundException e) { Log.w("VoieLibre", "Version illisible", e); tell("offline", null); }
        });
    }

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
                MessageDigest sha = MessageDigest.getInstance("SHA-256");
                try (OutputStream out = new FileOutputStream(apk)) { copy(BASE + "voie-libre.apk", out, MAX, sha); }
                if (!hex(sha.digest()).equals(r.sha256)) throw new IOException("Fichier incomplet ou modifié");
                PackageInfo p = activity.getPackageManager().getPackageArchiveInfo(apk.getPath(), 0);
                if (p == null || !activity.getPackageName().equals(p.packageName) || p.versionCode != r.code) throw new IOException("APK inattendu");
                commit(apk);
            } catch (IOException | NoSuchAlgorithmException | RuntimeException e) {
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
            if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
            int total = 0; int size = c.getContentLength(); int shown = -1; byte[] b = new byte[32768];
            try (InputStream in = c.getInputStream()) {
                for (int n; (n = in.read(b)) > 0; ) {
                    if ((total += n) > max) throw new IOException("Trop gros");
                    out.write(b, 0, n); if (sha == null) continue;
                    sha.update(b, 0, n); int percent = size > 0 ? (int) (100L * total / size) : 0;
                    if (percent / 10 != shown) { shown = percent / 10; tell("downloading", String.valueOf(percent)); }
                }
            }
        } finally { c.disconnect(); }
    }
    private void tell(String state, String detail) {
        Release r = release;
        try { listener.accept(new JSONObject().put("state", state).put("detail", detail).put("version", r == null ? null : r.name).put("notes", r == null ? null : r.notes)); }
        catch (JSONException e) { throw new IllegalStateException(e); }
    }
    static String hex(byte[] b) { StringBuilder s = new StringBuilder(); for (byte x : b) s.append(String.format("%02x", x)); return s.toString(); }
}
