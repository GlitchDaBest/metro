package fr.voielibre.app;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.speech.tts.TextToSpeech;

import java.util.Locale;

/** Notifications, vibration et voix, partagées par l'écran et le service. */
final class Alerts {
    static final String ALERT = "alertes", RIDE = "trajet";
    private static TextToSpeech tts;
    private static boolean ready;
    private static String pending;

    private Alerts() {}

    static NotificationManager manager(Context c) {
        NotificationManager m = c.getSystemService(NotificationManager.class);
        NotificationChannel a = new NotificationChannel(ALERT, "Alertes de descente et perturbations", NotificationManager.IMPORTANCE_HIGH);
        a.enableVibration(true); a.setVibrationPattern(new long[]{0, 400, 150, 400, 150, 400});
        m.createNotificationChannel(a);
        m.createNotificationChannel(new NotificationChannel(RIDE, "Trajet en cours", NotificationManager.IMPORTANCE_LOW));
        return m;
    }
    static Notification.Builder builder(Context c, String channel, String title, String text) {
        return new Notification.Builder(c, channel).setSmallIcon(R.drawable.ic_stat).setColor(0xFF12296B).setContentTitle(title).setContentText(text)
            .setStyle(new Notification.BigTextStyle().bigText(text)).setVisibility(Notification.VISIBILITY_PUBLIC)
            .setContentIntent(open(c, 0, ""));
    }
    /** Ouvre l'application, sur un écran précis si target est « traffic » ou « stop:identifiant ». */
    static PendingIntent open(Context c, int code, String target) {
        Intent i = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_NEW_TASK).putExtra(MainActivity.TARGET, target);
        return PendingIntent.getActivity(c, code, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
    /** Réveille l'application à l'heure dite, à la minute près si Android l'accorde. */
    static void wake(Context c, long time, PendingIntent what) {
        AlarmManager m = c.getSystemService(AlarmManager.class);
        if (Build.VERSION.SDK_INT < 31 || m.canScheduleExactAlarms()) m.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, time, what); else m.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, time, what);
    }
    static void show(Context c, String title, String text, String target) { show(c, title.hashCode(), title, text, target); }
    /** Même numéro : la nouvelle notification remplace la précédente. */
    static void show(Context c, int id, String title, String text, String target) {
        manager(c).notify(id, builder(c, ALERT, title, text).setContentIntent(open(c, 30 + Math.floorMod(target.hashCode(), 1000) * 1000, target)).setAutoCancel(true).setCategory(Notification.CATEGORY_REMINDER).build());
    }
    static void show(Context c, String title, String text) {
        manager(c).notify(title.hashCode(), builder(c, ALERT, title, text).setAutoCancel(true).setCategory(Notification.CATEGORY_NAVIGATION).build());
    }
    static void vibrate(Context c, long ms) {
        Vibrator v = c.getSystemService(Vibrator.class);
        if (v != null && v.hasVibrator()) v.vibrate(VibrationEffect.createOneShot(Math.max(1, Math.min(ms, 2000)), VibrationEffect.DEFAULT_AMPLITUDE));
    }
    static synchronized void speak(Context c, String text) {
        if (text.isEmpty()) { pending = null; if (tts != null) tts.stop(); return; }
        if (ready) { tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "vl"); return; }
        pending = text;
        if (tts == null) tts = new TextToSpeech(c.getApplicationContext(), Alerts::started);
    }
    private static synchronized void started(int status) {
        if (status != TextToSpeech.SUCCESS) { tts = null; return; }
        tts.setLanguage(Locale.FRANCE); ready = true;
        if (pending != null) tts.speak(pending, TextToSpeech.QUEUE_FLUSH, null, "vl");
        pending = null;
    }
}
