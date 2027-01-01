package com.guimar.tv;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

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
import java.security.MessageDigest;
import java.util.concurrent.ExecutorService;

/** Busca un .apk más nuevo en GitHub, lo descarga y pide a Android que lo instale. Android solo lo acepta si lleva la misma firma. */
final class Updater {
    interface Ear { void heard(String state, String name); }

    private static Updater live;
    private final Activity app;
    private final ExecutorService net;
    private final Ear ear;
    private final File file;
    private String name = "";
    private final SharedPreferences notes; // algunos Android cierran la app al darle el permiso: se apunta para seguir al volver
    private boolean ready = false, busy = false;

    Updater(Activity app, ExecutorService net, Ear ear) {
        this.app = app;
        this.net = net;
        this.ear = ear;
        notes = app.getSharedPreferences("actualizar", Context.MODE_PRIVATE);
        file = new File(app.getCacheDir(), "guimar.apk");
        live = this;
    }

    void stop() { if (live == this) live = null; }

    private void say(String state) { app.runOnUiThread(() -> { if (live == this) ear.heard(state, name); }); }

    void check() {
        if (ready) { say("ready"); return; }
        if (busy) return;
        busy = true;
        net.execute(() -> {
            try {
                JSONObject feed = new JSONObject(new String(read(BuildConfig.FEED + "?t=" + System.currentTimeMillis()), "UTF-8"));
                String n = feed.getString("name"), sum = feed.getString("sha256");
                if (feed.getInt("code") <= BuildConfig.VERSION_CODE || !n.matches("[0-9.]{3,12}")) { file.delete(); return; }
                if (!good(sum)) download(BuildConfig.APKS + "v" + n + "/guimar.apk");
                if (!good(sum)) { file.delete(); return; }
                name = n;
                ready = true;
                app.runOnUiThread(() -> { busy = false; if (live != this) return; if (!resume()) ear.heard("ready", name); });
            } catch (Exception ignored) { // sin conexión o publicación a medias: se volverá a mirar
            } finally {
                busy = false;
            }
        });
    }

    private boolean good(String sum) throws Exception {
        if (!file.exists()) return false;
        MessageDigest d = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(file)) { copy(in, null, d); }
        StringBuilder hex = new StringBuilder();
        for (byte b : d.digest()) hex.append(String.format("%02x", b));
        if (!hex.toString().equals(sum)) return false;
        PackageInfo p = app.getPackageManager().getPackageArchiveInfo(file.getPath(), 0);
        return p != null && app.getPackageName().equals(p.packageName) && p.versionCode > BuildConfig.VERSION_CODE;
    }

    private static void copy(InputStream in, OutputStream out, MessageDigest d) throws IOException {
        byte[] part = new byte[65536];
        for (int k; (k = in.read(part)) > 0; ) {
            if (out != null) out.write(part, 0, k);
            if (d != null) d.update(part, 0, k);
        }
    }

    private static HttpURLConnection connect(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(20000);
        if (c.getResponseCode() != 200) { c.disconnect(); throw new IOException("HTTP"); }
        return c;
    }

    private static byte[] read(String url) throws IOException {
        HttpURLConnection c = connect(url);
        try (InputStream in = c.getInputStream()) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            copy(in, out, null);
            return out.toByteArray();
        } finally { c.disconnect(); }
    }

    private void download(String url) throws IOException {
        HttpURLConnection c = connect(url);
        try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(file)) { copy(in, out, null); } finally { c.disconnect(); }
    }

    private boolean allowed() { return Build.VERSION.SDK_INT < 26 || app.getPackageManager().canRequestPackageInstalls(); }

    void install() {
        if (!ready || busy) return;
        if (!allowed()) { // Android lo pide una sola vez
            notes.edit().putLong("pedido", System.currentTimeMillis()).commit();
            try {
                app.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + app.getPackageName())));
            } catch (RuntimeException e) {
                notes.edit().clear().apply();
                say("permission");
            }
            return;
        }
        busy = true;
        say("working");
        net.execute(() -> {
            PackageInstaller all = app.getPackageManager().getPackageInstaller();
            int id = -1;
            try {
                PackageInstaller.SessionParams p = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                p.setAppPackageName(app.getPackageName());
                p.setSize(file.length());
                if (Build.VERSION.SDK_INT >= 31) p.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
                id = all.createSession(p);
                try (PackageInstaller.Session s = all.openSession(id)) {
                    try (InputStream in = new FileInputStream(file); OutputStream out = s.openWrite("guimar", 0, file.length())) {
                        copy(in, out, null);
                        s.fsync(out);
                    }
                    int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
                    s.commit(PendingIntent.getBroadcast(app, id, new Intent(app, Result.class), flags).getIntentSender());
                }
            } catch (Exception e) {
                if (id >= 0) try { all.abandonSession(id); } catch (RuntimeException ignored) { }
                busy = false;
                say("error");
            }
        });
    }

    /** De vuelta de los ajustes de Android: si ya lo ha permitido, se sigue. */
    void resumed() {
        if (ready && !busy && notes.contains("pedido") && !resume()) say("permission");
    }

    private boolean resume() {
        long at = notes.getLong("pedido", 0);
        if (at == 0) return false;
        notes.edit().clear().apply();
        if (!allowed() || Math.abs(System.currentTimeMillis() - at) > 15 * 60000) return false;
        install();
        return true;
    }

    public static final class Result extends BroadcastReceiver {
        @Override
        public void onReceive(Context context, Intent i) {
            Updater u = live;
            if (u == null) return;
            int status = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
            u.busy = false;
            if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                Intent ask = i.getParcelableExtra(Intent.EXTRA_INTENT);
                try { u.app.startActivity(ask); } catch (RuntimeException e) { u.say("error"); }
            } else if (status == PackageInstaller.STATUS_FAILURE_ABORTED) u.say("ready");
            else if (status != PackageInstaller.STATUS_SUCCESS) u.say("error");
        }
    }
}
