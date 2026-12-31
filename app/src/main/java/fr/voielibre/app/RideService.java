package fr.voielibre.app;

import android.Manifest;
import android.app.Notification;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/** Suit le trajet en arrière-plan et prévient avant l'arrêt de descente, même écran éteint. */
public final class RideService extends Service implements LocationListener {
    static final String PLAN = "plan";
    private static final int ID = 1;
    private final RideTracker tracker = new RideTracker();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable tick = this::tick;
    private PowerManager.WakeLock lock;
    private LocationManager gps;
    private Location last;
    private String shown;

    static boolean allowed(Context c) {
        return c.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
            || c.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int id) {
        try {
            Notification n = Alerts.builder(this, Alerts.RIDE, "Trajet en cours", "Je vous préviens avant votre arrêt.").setOngoing(true).build();
            Alerts.manager(this);
            if (Build.VERSION.SDK_INT >= 29) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION); else startForeground(ID, n);
            tracker.load(intent.getStringExtra(PLAN));
        } catch (Exception e) { Log.e("VoieLibre", "Suivi impossible", e); stopSelf(); return START_NOT_STICKY; }
        if (lock == null) {
            lock = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "voielibre:trajet");
            lock.acquire(4 * 3600_000L);
            gps = getSystemService(LocationManager.class);
            try {
                for (String p : new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER})
                    if (gps.getAllProviders().contains(p)) gps.requestLocationUpdates(p, 5000, 0, this, Looper.getMainLooper());
            } catch (SecurityException e) { Log.w("VoieLibre", "Pas de GPS, suivi d'après l'horaire"); }
        }
        shown = null; handler.removeCallbacks(tick); tick();
        return START_REDELIVER_INTENT;
    }

    private void tick() {
        long now = System.currentTimeMillis();
        boolean fresh = last != null && SystemClock.elapsedRealtimeNanos() - last.getElapsedRealtimeNanos() < 30_000_000_000L && last.getAccuracy() <= 120;
        RideTracker.Ride r = tracker.update(now, fresh ? new double[]{last.getLatitude(), last.getLongitude()} : null);
        if (r != null) {
            Alerts.show(this, "Descendez au prochain arrêt", r.stop);
            Alerts.vibrate(this, 1200);
            if (tracker.voice) Alerts.speak(this, "Descendez au prochain arrêt : " + r.stop);
        }
        if (tracker.finished(now)) { stopSelf(); return; }
        RideTracker.Ride next = tracker.current();
        String text = next.line + (now < next.departure ? " à " + hour(next.departure) + ", descente à " : " : descente à ") + next.stop + " vers " + hour(next.arrival);
        if (!text.equals(shown)) { shown = text; Alerts.manager(this).notify(ID, Alerts.builder(this, Alerts.RIDE, "Vers " + tracker.dest, text).setOngoing(true).build()); }
        handler.postDelayed(tick, 5000);
    }
    private static String hour(long t) {
        SimpleDateFormat f = new SimpleDateFormat("HH:mm", Locale.FRANCE); f.setTimeZone(TimeZone.getTimeZone("Europe/Paris")); return f.format(new Date(t));
    }

    @Override public void onLocationChanged(Location l) {
        // Une position réseau grossière ne doit pas remplacer un GPS précis encore frais
        if (last == null || l.getAccuracy() <= last.getAccuracy() * 1.5 || l.getElapsedRealtimeNanos() - last.getElapsedRealtimeNanos() > 15_000_000_000L) last = l;
    }
    @Override public void onProviderDisabled(String p) {}
    @Override public void onProviderEnabled(String p) {}
    @Override public void onStatusChanged(String p, int s, Bundle b) {}

    @Override public void onDestroy() {
        handler.removeCallbacks(tick);
        if (gps != null) gps.removeUpdates(this);
        if (lock != null && lock.isHeld()) lock.release();
        super.onDestroy();
    }
}
