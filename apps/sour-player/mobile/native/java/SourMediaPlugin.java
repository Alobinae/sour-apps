package com.anjalo.sourplayer;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Base64;

import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.google.mlkit.vision.codescanner.GmsBarcodeScanner;
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning;
import com.google.zxing.BarcodeFormat;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.qrcode.QRCodeWriter;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;

// The web app's way into Android: what's playing (notification, lock screen, widget, Android Auto),
// the queue (Android Auto's Up next), app updates, offline songs, notifications, QR codes, shared
// links, Quick Settings tiles, and headphones or the car connecting.
@CapacitorPlugin(
    name = "SourMedia",
    permissions = { @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }) }
)
public class SourMediaPlugin extends Plugin {

    static SourMediaPlugin instance;
    // something opened the app (a shared link, a tile) before the web app was listening
    static JSObject pendingIntent;
    private boolean askedForNotifications = false;
    private static final String UPDATES_CHANNEL = "updates";

    @Override
    public void load() {
        instance = this;
        watchAudioDevices();
        watchVolume();
        watchDisplays();
    }

    // ---------- the phone's media volume (the side buttons move it too): the slider in the app's player ----------
    private AudioManager audio() {
        return (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
    }

    private double mediaVolume() {
        AudioManager am = audio();
        int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
        return max > 0 ? am.getStreamVolume(AudioManager.STREAM_MUSIC) / (double) max : 0;
    }

    @PluginMethod
    public void volume(PluginCall call) {
        JSObject r = new JSObject();
        r.put("value", mediaVolume());
        // (0.17) how many steps the phone's media volume has
        r.put("steps", audio().getStreamMaxVolume(AudioManager.STREAM_MUSIC));
        call.resolve(r);
    }

    @PluginMethod
    public void setVolume(PluginCall call) {
        AudioManager am = audio();
        int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
        double v = Math.max(0, Math.min(1, call.getDouble("value", 1.0)));
        am.setStreamVolume(AudioManager.STREAM_MUSIC, (int) Math.round(v * max), 0);
        call.resolve();
    }

    private void watchVolume() {
        getContext().getContentResolver().registerContentObserver(Settings.System.CONTENT_URI, true,
            new android.database.ContentObserver(new android.os.Handler(android.os.Looper.getMainLooper())) {
                @Override
                public void onChange(boolean selfChange) {
                    JSObject d = new JSObject();
                    d.put("value", mediaVolume());
                    notifyListeners("volume", d);
                }
            });
    }

    // ---------- Sour Player TV (part of the app since 0.11): a TV connected as a second screen (a cable or
    // wireless display) shows the party big, without buttons; the phone keeps the controls ----------
    private android.app.Presentation tv;
    private android.webkit.WebView tvWeb;
    private String tvUrl;

    private android.view.Display[] tvDisplays() {
        android.hardware.display.DisplayManager dm =
            (android.hardware.display.DisplayManager) getContext().getSystemService(Context.DISPLAY_SERVICE);
        return dm.getDisplays(android.hardware.display.DisplayManager.DISPLAY_CATEGORY_PRESENTATION);
    }

    @PluginMethod
    public void tvShow(PluginCall call) {
        tvUrl = call.getString("url");
        getActivity().runOnUiThread(this::updateTv);
        JSObject r = new JSObject();
        r.put("screens", tvDisplays().length);
        call.resolve(r);
    }

    private void updateTv() {
        android.view.Display[] ds = tvDisplays();
        if (tvUrl == null || ds.length == 0) {
            if (tv != null) tv.dismiss();
            tv = null;
            tvWeb = null;
            return;
        }
        if (tv == null || tv.getDisplay().getDisplayId() != ds[0].getDisplayId()) {
            if (tv != null) tv.dismiss();
            tv = new android.app.Presentation(getActivity(), ds[0]);
            tvWeb = new android.webkit.WebView(tv.getContext());
            tvWeb.setBackgroundColor(Color.rgb(11, 11, 15));
            android.webkit.WebSettings s = tvWeb.getSettings();
            s.setJavaScriptEnabled(true);
            s.setDomStorageEnabled(true);
            s.setMediaPlaybackRequiresUserGesture(false);
            s.setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            tv.setContentView(tvWeb);
            tv.show();
        }
        if (!tvUrl.equals(tvWeb.getUrl())) tvWeb.loadUrl(tvUrl);
    }

    private void watchDisplays() {
        android.hardware.display.DisplayManager dm =
            (android.hardware.display.DisplayManager) getContext().getSystemService(Context.DISPLAY_SERVICE);
        dm.registerDisplayListener(new android.hardware.display.DisplayManager.DisplayListener() {
            @Override public void onDisplayAdded(int id) { tvChanged(); }
            @Override public void onDisplayRemoved(int id) { tvChanged(); }
            @Override public void onDisplayChanged(int id) {}
        }, new android.os.Handler(android.os.Looper.getMainLooper()));
    }

    private void tvChanged() {
        updateTv();
        JSObject d = new JSObject();
        d.put("screens", tvDisplays().length);
        notifyListeners("tv", d);
    }

    // the notification, lock screen, headset, widget, tile or car asked for something
    static void send(String action, JSObject extra) {
        SourMediaPlugin plugin = instance;
        if (plugin == null) return;
        JSObject data = extra == null ? new JSObject() : extra;
        data.put("action", action);
        plugin.notifyListeners("action", data);
    }

    // a link shared to Sour Player, or a Quick Settings tile
    static void handleIntent(Intent intent) {
        if (intent == null) return;
        JSObject data = null;
        if (Intent.ACTION_SEND.equals(intent.getAction()) && "text/plain".equals(intent.getType())) {
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (text != null && !text.isEmpty()) {
                data = new JSObject();
                data.put("type", "share");
                data.put("text", text);
            }
        } else if (intent.hasExtra("sour_action")) {
            data = new JSObject();
            data.put("type", intent.getStringExtra("sour_action"));
            intent.removeExtra("sour_action");
        }
        if (data == null) return;
        pendingIntent = data;
        if (instance != null) instance.notifyListeners("intent", data);
    }

    // the web app asks once it's listening (covers links shared while the app was closed)
    @PluginMethod
    public void takeIntent(PluginCall call) {
        JSObject result = new JSObject();
        if (pendingIntent != null) result.put("intent", pendingIntent);
        pendingIntent = null;
        call.resolve(result);
    }

    private void askForNotifications() {
        if (askedForNotifications || Build.VERSION.SDK_INT < 33 || getActivity() == null) return;
        askedForNotifications = true;
        if (getPermissionState("notifications") != PermissionState.GRANTED) {
            ActivityCompat.requestPermissions(getActivity(), new String[] { Manifest.permission.POST_NOTIFICATIONS }, 4711);
        }
    }

    @PluginMethod
    public void update(PluginCall call) {
        SourMediaService.NowPlaying now = new SourMediaService.NowPlaying();
        now.title = call.getString("title", "");
        now.artist = call.getString("artist", "");
        now.album = call.getString("album", "");
        now.art = call.getString("art", "");
        now.lyric = call.getString("lyric", "");
        now.friends = call.getString("friends", "");
        now.duration = (long) (call.getDouble("duration", 0.0) * 1000);
        now.position = (long) (call.getDouble("position", 0.0) * 1000);
        now.playing = call.getBoolean("playing", false);
        if (now.playing) askForNotifications();
        SourMediaService.show(getContext(), now);
        call.resolve();
    }

    @PluginMethod
    public void setQueue(PluginCall call) {
        JSArray items = call.getArray("items", new JSArray());
        List<SourMediaService.QueueItem> queue = new ArrayList<>();
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null) continue;
            SourMediaService.QueueItem q = new SourMediaService.QueueItem();
            q.index = i;
            q.title = item.optString("title", "");
            q.artist = item.optString("artist", "");
            q.art = item.optString("art", "");
            queue.add(q);
        }
        SourMediaService.setQueue(queue);
        call.resolve();
    }

    @PluginMethod
    public void info(PluginCall call) {
        JSObject result = new JSObject();
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            result.put("version", info.versionName);
            result.put("code", Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode);
        } catch (Exception e) {
            result.put("version", "0");
            result.put("code", 0);
        }
        call.resolve(result);
    }

    // ---- notifications (a request finished, a friend started Group Play, a new release)

    @PluginMethod
    public void notify(PluginCall call) {
        askForNotifications();
        NotificationManager manager = getContext().getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26 && manager.getNotificationChannel(UPDATES_CHANNEL) == null) {
            manager.createNotificationChannel(new NotificationChannel(UPDATES_CHANNEL, "Requests and friends", NotificationManager.IMPORTANCE_DEFAULT));
        }
        Intent open = getContext().getPackageManager().getLaunchIntentForPackage(getContext().getPackageName());
        PendingIntent tap = open == null ? null : PendingIntent.getActivity(getContext(), 1, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.Builder b = new NotificationCompat.Builder(getContext(), UPDATES_CHANNEL)
            .setSmallIcon(android.R.drawable.stat_notify_chat)
            .setContentTitle(call.getString("title", "Sour Player"))
            .setContentText(call.getString("text", ""))
            .setAutoCancel(true);
        if (tap != null) b.setContentIntent(tap);
        try {
            manager.notify(1000 + (call.getString("id", "").hashCode() & 0xffff), b.build());
        } catch (SecurityException ignored) {
            // notifications turned off for the app
        }
        call.resolve();
    }

    // ---- network (data saver, offline downloads on Wi-Fi only)

    @PluginMethod
    public void network(PluginCall call) {
        JSObject result = new JSObject();
        String type = "none";
        try {
            ConnectivityManager cm = getContext().getSystemService(ConnectivityManager.class);
            NetworkCapabilities caps = cm.getNetworkCapabilities(cm.getActiveNetwork());
            if (caps != null) {
                if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) type = "wifi";
                else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) type = "cellular";
                else type = "other";
            }
        } catch (Exception ignored) {
            // unknown
        }
        result.put("type", type);
        call.resolve(result);
    }

    // ---- offline songs (kept in the app's own storage)

    private File offlineDir() {
        File dir = new File(getContext().getFilesDir(), "offline");
        dir.mkdirs();
        return dir;
    }

    private static String safe(String id) {
        return id.replaceAll("[^A-Za-z0-9_-]", "_");
    }

    @PluginMethod
    public void saveOffline(PluginCall call) {
        String id = call.getString("id");
        String url = call.getString("url");
        String ext = call.getString("ext", "mp3").replaceAll("[^A-Za-z0-9]", "");
        if (id == null || url == null) {
            call.reject("Missing song");
            return;
        }
        new Thread(() -> {
            File target = new File(offlineDir(), safe(id) + "." + ext);
            File part = new File(target.getPath() + ".part");
            try {
                HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setConnectTimeout(20000);
                conn.setReadTimeout(60000);
                try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(part)) {
                    byte[] buffer = new byte[65536];
                    int n;
                    while ((n = in.read(buffer)) > 0) out.write(buffer, 0, n);
                }
                if (target.exists()) target.delete();
                if (!part.renameTo(target)) throw new Exception("Could not save it");
                JSObject result = new JSObject();
                result.put("path", target.getAbsolutePath());
                result.put("size", target.length());
                call.resolve(result);
            } catch (Exception e) {
                part.delete();
                call.reject("Download failed: " + e.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void listOffline(PluginCall call) {
        JSArray list = new JSArray();
        File[] files = offlineDir().listFiles();
        if (files != null) {
            for (File f : files) {
                if (f.getName().endsWith(".part")) continue;
                JSObject item = new JSObject();
                String name = f.getName();
                item.put("file", name.contains(".") ? name.substring(0, name.lastIndexOf('.')) : name);
                item.put("path", f.getAbsolutePath());
                item.put("size", f.length());
                list.put(item);
            }
        }
        JSObject result = new JSObject();
        result.put("files", list);
        call.resolve(result);
    }

    @PluginMethod
    public void removeOffline(PluginCall call) {
        String id = call.getString("id", "");
        File[] files = offlineDir().listFiles();
        if (files != null) for (File f : files) if (f.getName().startsWith(safe(id) + ".")) f.delete();
        call.resolve();
    }

    @PluginMethod
    public void clearOffline(PluginCall call) {
        File[] files = offlineDir().listFiles();
        if (files != null) for (File f : files) f.delete();
        call.resolve();
    }

    // ---- QR codes (listen along and Group Play invites)

    @PluginMethod
    public void qr(PluginCall call) {
        try {
            int size = 600;
            BitMatrix m = new QRCodeWriter().encode(call.getString("text", ""), BarcodeFormat.QR_CODE, size, size);
            Bitmap bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
            for (int x = 0; x < size; x++) for (int y = 0; y < size; y++) bmp.setPixel(x, y, m.get(x, y) ? Color.BLACK : Color.WHITE);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            bmp.compress(Bitmap.CompressFormat.PNG, 100, out);
            JSObject result = new JSObject();
            result.put("image", "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP));
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Couldn't make the code");
        }
    }

    @PluginMethod
    public void scanQr(PluginCall call) {
        GmsBarcodeScanner scanner = GmsBarcodeScanning.getClient(getContext());
        scanner.startScan()
            .addOnSuccessListener((barcode) -> {
                JSObject result = new JSObject();
                result.put("text", barcode.getRawValue());
                call.resolve(result);
            })
            .addOnCanceledListener(() -> call.reject("cancelled"))
            .addOnFailureListener((e) -> call.reject("The scanner isn't available on this phone"));
    }

    // ---- "What's playing?": the phone's own song recognition (Google or Shazam)

    @PluginMethod
    public void musicSearch(PluginCall call) {
        Intent[] tries = {
            new Intent("com.google.android.googlequicksearchbox.MUSIC_SEARCH"),
            getContext().getPackageManager().getLaunchIntentForPackage("com.shazam.android"),
        };
        for (Intent intent : tries) {
            if (intent == null) continue;
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                getContext().startActivity(intent);
                call.resolve();
                return;
            } catch (Exception ignored) {
                // try the next one
            }
        }
        call.reject("No song recognition on this phone (install Shazam, or use the Google app)");
    }

    // ---- headphones, Bluetooth and the car

    private boolean devicesListed = false;

    private void watchAudioDevices() {
        AudioManager audio = getContext().getSystemService(AudioManager.class);
        audio.registerAudioDeviceCallback(new AudioDeviceCallback() {
            @Override
            public void onAudioDevicesAdded(AudioDeviceInfo[] devices) {
                // the first call lists what's already connected: not a new connection
                if (!devicesListed) {
                    devicesListed = true;
                    return;
                }
                report(devices, true);
            }

            @Override
            public void onAudioDevicesRemoved(AudioDeviceInfo[] devices) {
                report(devices, false);
            }
        }, null);
        // unplugged headphones / Bluetooth gone: pause like every music app
        IntentFilter noisy = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
        BroadcastReceiver receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                send("noisy", null);
            }
        };
        if (Build.VERSION.SDK_INT >= 33) getContext().registerReceiver(receiver, noisy, Context.RECEIVER_NOT_EXPORTED);
        else getContext().registerReceiver(receiver, noisy);
    }

    private void report(AudioDeviceInfo[] devices, boolean connected) {
        for (AudioDeviceInfo d : devices) {
            if (!d.isSink()) continue;
            int t = d.getType();
            boolean bluetooth = t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP;
            boolean wired = t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES || t == AudioDeviceInfo.TYPE_WIRED_HEADSET || t == AudioDeviceInfo.TYPE_USB_HEADSET;
            if (!bluetooth && !wired) continue;
            JSObject data = new JSObject();
            data.put("connected", connected);
            data.put("bluetooth", bluetooth);
            data.put("name", String.valueOf(d.getProductName()));
            notifyListeners("device", data);
        }
    }

    // ---- icon packs

    @PluginMethod
    public void setIcon(PluginCall call) {
        String pack = call.getString("pack", "classic");
        String[] packs = { "classic", "lime", "grapefruit", "blueberry", "grape", "gold", "mono", "negative", "pixel" };
        boolean known = false;
        for (String p : packs) known |= p.equals(pack);
        if (!known) pack = "classic";
        // (0.16) Citrus mode: the launcher entry with the other app's icon and name (Citrus Player's in Sour
        // Player, Sour Player's in Citrus Player). "citrus" says which look is wanted; without it, this app's own.
        boolean citrusBuild = getContext().getPackageName().contains("citrus");
        boolean wantCitrus = Boolean.TRUE.equals(call.getBoolean("citrus", citrusBuild));
        String wantedFamily = wantCitrus == citrusBuild ? "Icon" : "OtherIcon";
        PackageManager pm = getContext().getPackageManager();
        // the wanted entry on first, then the others off (never a moment without any entry)
        for (int pass = 0; pass < 2; pass++) {
            for (String family : new String[] { "Icon", "OtherIcon" }) {
                for (String p : packs) {
                    boolean wanted = family.equals(wantedFamily) && p.equals(pack);
                    if (wanted != (pass == 0)) continue;
                    ComponentName alias = new ComponentName(
                        getContext().getPackageName(),
                        "com.anjalo.sourplayer." + family + Character.toUpperCase(p.charAt(0)) + p.substring(1)
                    );
                    int state = wanted ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED : PackageManager.COMPONENT_ENABLED_STATE_DISABLED;
                    try {
                        if (pm.getComponentEnabledSetting(alias) != state) pm.setComponentEnabledSetting(alias, state, PackageManager.DONT_KILL_APP);
                    } catch (IllegalArgumentException e) {
                        // no such entry in this copy of the app
                    }
                }
            }
        }
        call.resolve();
    }

    // ---- app updates

    private File updateFile() {
        File dir = new File(getContext().getCacheDir(), "updates");
        dir.mkdirs();
        return new File(dir, "sour-player.apk");
    }

    @PluginMethod
    public void downloadUpdate(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !url.startsWith("https://")) {
            call.reject("No update link");
            return;
        }
        new Thread(() -> {
            File target = updateFile();
            File part = new File(target.getPath() + ".part");
            try {
                HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(20000);
                conn.setReadTimeout(60000);
                long total = conn.getContentLengthLong();
                try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(part)) {
                    byte[] buffer = new byte[65536];
                    long done = 0;
                    int lastPercent = -1;
                    int n;
                    while ((n = in.read(buffer)) > 0) {
                        out.write(buffer, 0, n);
                        done += n;
                        int percent = total > 0 ? (int) (done * 100 / total) : 0;
                        if (percent != lastPercent) {
                            lastPercent = percent;
                            JSObject progress = new JSObject();
                            progress.put("percent", percent);
                            notifyListeners("update", progress);
                        }
                    }
                }
                if (target.exists()) target.delete();
                if (!part.renameTo(target)) throw new Exception("Could not save the update");
                call.resolve();
            } catch (Exception e) {
                part.delete();
                call.reject("The update didn't download: " + e.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void installUpdate(PluginCall call) {
        File apk = updateFile();
        if (!apk.exists()) {
            call.reject("No update downloaded");
            return;
        }
        if (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
            Intent allow = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
            allow.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(allow);
            call.resolve();
            return;
        }
        Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
        Intent install = new Intent(Intent.ACTION_VIEW);
        install.setDataAndType(uri, "application/vnd.android.package-archive");
        install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(install);
        call.resolve();
    }

    // ---------- (0.17) the vault: the login kept outside the web page (src/renderer/auth/vault.ts) ----------
    // Each value is encrypted with an AES-256-GCM key that lives in the AndroidKeyStore (it never leaves the
    // phone's secure hardware) and stored in SharedPreferences "sour-vault". That file is left out of backups
    // and device transfers (setup-android.mjs): the key can't come along, so a copy would be useless anyway.
    // Anything that can't be read (a new key after a reset, a damaged entry) answers null: one more login.
    private static final String VAULT_ALIAS = "sour-vault";
    private static final String VAULT_PREFS = "sour-vault";

    private javax.crypto.SecretKey vaultKey() throws Exception {
        java.security.KeyStore store = java.security.KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        java.security.Key existing = store.getKey(VAULT_ALIAS, null);
        if (existing instanceof javax.crypto.SecretKey) return (javax.crypto.SecretKey) existing;
        javax.crypto.KeyGenerator generator = javax.crypto.KeyGenerator.getInstance(
            android.security.keystore.KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new android.security.keystore.KeyGenParameterSpec.Builder(VAULT_ALIAS,
                android.security.keystore.KeyProperties.PURPOSE_ENCRYPT | android.security.keystore.KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(android.security.keystore.KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(android.security.keystore.KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
        return generator.generateKey();
    }

    private android.content.SharedPreferences vaultPrefs() {
        return getContext().getSharedPreferences(VAULT_PREFS, Context.MODE_PRIVATE);
    }

    private static boolean vaultKeyOk(String key) {
        return key != null && !key.isEmpty() && key.length() <= 120;
    }

    @PluginMethod
    public void vaultGet(PluginCall call) {
        String key = call.getString("key", "");
        JSObject r = new JSObject();
        r.put("value", JSONObject.NULL);
        if (!vaultKeyOk(key)) {
            call.resolve(r);
            return;
        }
        String saved = vaultPrefs().getString(key, null);
        if (saved != null) {
            try {
                String[] parts = saved.split(":", 2);
                byte[] iv = Base64.decode(parts[0], Base64.NO_WRAP);
                byte[] data = Base64.decode(parts[1], Base64.NO_WRAP);
                javax.crypto.Cipher cipher = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(javax.crypto.Cipher.DECRYPT_MODE, vaultKey(), new javax.crypto.spec.GCMParameterSpec(128, iv));
                r.put("value", new String(cipher.doFinal(data), java.nio.charset.StandardCharsets.UTF_8));
            } catch (Exception e) {
                // unreadable (the key was reset): forget it
                vaultPrefs().edit().remove(key).apply();
            }
        }
        call.resolve(r);
    }

    @PluginMethod
    public void vaultSet(PluginCall call) {
        String key = call.getString("key", "");
        String value = call.getString("value", null);
        if (!vaultKeyOk(key) || value == null || value.length() > 8000) {
            call.reject("That can't be kept");
            return;
        }
        try {
            javax.crypto.Cipher cipher = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(javax.crypto.Cipher.ENCRYPT_MODE, vaultKey());
            byte[] data = cipher.doFinal(value.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            String saved = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(data, Base64.NO_WRAP);
            vaultPrefs().edit().putString(key, saved).apply();
            call.resolve();
        } catch (Exception e) {
            call.reject("Couldn't keep it on this phone: " + e.getMessage());
        }
    }

    @PluginMethod
    public void vaultRemove(PluginCall call) {
        String key = call.getString("key", "");
        if (vaultKeyOk(key)) vaultPrefs().edit().remove(key).apply();
        call.resolve();
    }
}
