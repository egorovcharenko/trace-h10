package dev.trace.h10;

import static dev.trace.h10.Samples.u16;

import android.app.*;
import android.bluetooth.*;
import android.bluetooth.le.*;
import android.content.*;
import android.os.*;
import java.io.*;
import java.net.*;
import java.time.*;
import java.time.format.*;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

public class Relay extends Service {

  static volatile boolean running;
  static volatile String state = "Searching for H10",
    choices = "",
    cloud = "Uploads every minute",
    problem = "";

  static String detail() {
    return cloud + (problem.isEmpty() ? "" : "\n" + problem);
  }

  final Handler h = new Handler(Looper.getMainLooper());
  final ExecutorService network = Executors.newSingleThreadExecutor();
  final Map<String, String> devices = new LinkedHashMap<>();
  BluetoothAdapter radio;
  BluetoothLeScanner scanner;
  BluetoothGatt g;
  SharedPreferences prefs;
  NotificationManager nm;
  BluetoothGattCharacteristic cp, data, hr;
  long last, started, anchor, wall, prevE, prevA, end, first, lastMotion, lastHR;
  boolean scanning, busy, paused, alive;
  int stage;
  String name = "";
  StringBuilder[] rows = empty();
  final Pending queue = new Pending();
  final ExecutorService encoder = Executors.newSingleThreadExecutor();
  int encoding;

  static StringBuilder[] empty() {
    return new StringBuilder[] {
      new StringBuilder(),
      new StringBuilder(),
      new StringBuilder(),
      new StringBuilder(),
    };
  }

  static final DateTimeFormatter fmt = DateTimeFormatter.ofPattern(
    "yyyy-MM-dd'T'HH:mm:ss.SSS",
    Locale.US
  ).withZone(ZoneId.systemDefault());

  static String ts(long ms) {
    return fmt.format(Instant.ofEpochMilli(ms));
  }

  static long now() {
    return SystemClock.elapsedRealtime();
  }

  static UUID id(String s) {
    return UUID.fromString(
      s.length() == 4
        ? "0000" + s + "-0000-1000-8000-00805f9b34fb"
        : "fb005c" + s + "-02e7-f387-1cad-8acd2d8df0c8"
    );
  }

  public IBinder onBind(Intent i) {
    return null;
  }

  Notification note() {
    return new Notification.Builder(this, "trace")
      .setContentTitle(state)
      .setContentText(detail())
      .setSmallIcon(android.R.drawable.stat_notify_sync_noanim)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setContentIntent(
        PendingIntent.getActivity(
          this,
          0,
          new Intent(this, Main.class),
          PendingIntent.FLAG_IMMUTABLE
        )
      )
      .build();
  }

  void set(String s) {
    state = s;
    if (alive) nm.notify(21, note());
  }

  public void onCreate() {
    super.onCreate();
    running = true;
    alive = true;
    prefs = getSharedPreferences("auto", 0);
    radio = getSystemService(BluetoothManager.class).getAdapter();
    nm = getSystemService(NotificationManager.class);
    nm.createNotificationChannel(
      new NotificationChannel(
        "trace",
        "Sensor and upload status",
        NotificationManager.IMPORTANCE_LOW
      )
    );
    state = "Searching for H10";
    choices = "";
    cloud = "Uploads every minute";
    problem = "";
    startForeground(21, note());
    h.post(tick);
  }

  public int onStartCommand(Intent i, int f, int n) {
    if (i != null && "pause".equals(i.getAction())) {
      paused = true;
      close();
      set("Paused");
      flush();
      rows = empty();
      if (queue.isEmpty() && encoding == 0) stopSelf();
      return START_NOT_STICKY;
    }
    if (!prefs.getBoolean("on", false)) {
      stopSelf();
      return START_NOT_STICKY;
    }
    paused = false;
    if (i != null && devices.containsKey(i.getStringExtra("address"))) connect(
      i.getStringExtra("address")
    );
    return START_STICKY;
  }

  public void onDestroy() {
    running = false;
    alive = false;
    paused = true;
    close();
    h.removeCallbacksAndMessages(null);
    encoder.shutdown();
    network.shutdown();
    super.onDestroy();
  }

  final Runnable tick = new Runnable() {
    public void run() {
      if (!alive) return;
      if (
        checkSelfPermission("android.permission.BLUETOOTH_CONNECT") !=
          android.content.pm.PackageManager.PERMISSION_GRANTED ||
        checkSelfPermission("android.permission.BLUETOOTH_SCAN") !=
          android.content.pm.PackageManager.PERMISSION_GRANTED
      ) {
        prefs.edit().putBoolean("on", false).apply();
        stopSelf();
        return;
      }
      if (!paused && radio != null) {
        if (
          g != null &&
          last > 0 &&
          now() - started > 45000 &&
          (now() - lastMotion > 15000 || now() - lastHR > 15000)
        ) retry("Missing sensor stream");
        if (
          g != null &&
          ((last == 0 && now() - started > 35000) ||
            (last > 0 && now() - last > 9000))
        ) retry("Stream stalled");
        if (
          g == null && !scanning && choices.isEmpty() && now() >= started
        ) scan();
        if (end > 0 && now() - first >= 59500) flush();
      }
      if (!queue.isEmpty() && now() >= retryTime) send();
      h.postDelayed(this, g == null ? 5000 : 1000);
    }
  };
  final ScanCallback scanCallback = new ScanCallback() {
    public void onScanFailed(int code) {
      if (scanning) retry("Scan unavailable · " + code);
    }

    public void onScanResult(int type, ScanResult result) {
      if (!scanning || result.getScanRecord() == null) return;
      String n = result.getScanRecord().getDeviceName();
      if (n == null || !n.matches("Polar H10 [0-9A-Fa-f]{6,10}")) return;
      devices.put(result.getDevice().getAddress(), n.substring(10).trim());
    }
  };

  void scan() {
    if (
      checkSelfPermission(android.Manifest.permission.BLUETOOTH_SCAN) !=
      android.content.pm.PackageManager.PERMISSION_GRANTED
    ) return;
    if (!radio.isEnabled()) {
      set("Turn Bluetooth on");
      return;
    }
    scanner = radio.getBluetoothLeScanner();
    if (scanner == null) return;
    devices.clear();
    scanning = true;
    set("Searching for H10");
    ScanFilter filter = new ScanFilter.Builder()
      .setServiceUuid(new ParcelUuid(id("180d")))
      .build();
    scanner.startScan(
      Collections.singletonList(filter),
      new ScanSettings.Builder()
        .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
        .build(),
      scanCallback
    );
    h.postDelayed(finishScan, 4000);
  }

  final Runnable finishScan = () -> {
    if (!scanning) return;
    stopScan();
    String known = prefs.getString("strap", "");
    if (
      devices.size() == 1 &&
      (devices.containsKey(known) || (known.isEmpty() && Main.visible))
    ) {
      connect(devices.keySet().iterator().next());
      return;
    }
    if (devices.size() > 1) {
      StringBuilder items = new StringBuilder();
      for (String a : devices.keySet())
        items.append(devices.get(a)).append(' ').append(a).append('\n');
      choices = items.toString();
      set("Confirm your H10");
      h.postDelayed(() -> {
        if (g == null) choices = "";
      }, 30000);
      return;
    }
    started = now() + 10000;
    set(
      known.isEmpty() ? "Open H10 ECG near your H10" : "Waiting for your H10"
    );
  };

  void stopScan() {
    if (scanning) {
      scanning = false;
      h.removeCallbacks(finishScan);
      try {
        if (radio.isEnabled()) scanner.stopScan(scanCallback);
      } catch (SecurityException | IllegalStateException ignored) {}
    }
  }

  void connect(String address) {
    if (
      checkSelfPermission(android.Manifest.permission.BLUETOOTH_CONNECT) !=
      android.content.pm.PackageManager.PERMISSION_GRANTED
    ) return;
    if (g != null || paused || !radio.isEnabled()) return;
    stopScan();
    choices = "";
    started = now();
    last = 0;
    name = devices.get(address);
    set("Connecting · " + name);
    g = radio
      .getRemoteDevice(address)
      .connectGatt(
        this,
        false,
        cb,
        BluetoothDevice.TRANSPORT_LE,
        BluetoothDevice.PHY_LE_1M_MASK,
        h
      );
  }

  void close() {
    stopScan();
    choices = "";
    if (g != null) {
      BluetoothGatt old = g;
      g = null;
      try {
        old.disconnect();
        old.close();
      } catch (SecurityException ignored) {}
    }
    last = anchor = prevA = prevE = lastHR = lastMotion = 0;
    stage = 0;
  }

  void retry(String why) {
    close();
    flush();
    rows = empty();
    started = now() + 5000;
    set(why + " · retrying");
  }

  void subscribe(BluetoothGattCharacteristic c, boolean indication) {
    if (
      checkSelfPermission(android.Manifest.permission.BLUETOOTH_CONNECT) !=
      android.content.pm.PackageManager.PERMISSION_GRANTED
    ) return;
    if (c == null || !g.setCharacteristicNotification(c, true)) {
      retry("Service unavailable");
      return;
    }
    BluetoothGattDescriptor d = c.getDescriptor(id("2902"));
    if (
      d == null ||
      g.writeDescriptor(
        d,
        indication
          ? BluetoothGattDescriptor.ENABLE_INDICATION_VALUE
          : BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
      ) != BluetoothStatusCodes.SUCCESS
    ) retry("Subscribe failed");
  }

  void startStream(boolean motion) {
    if (
      checkSelfPermission(android.Manifest.permission.BLUETOOTH_CONNECT) !=
      android.content.pm.PackageManager.PERMISSION_GRANTED
    ) return;
    byte[] cmd = motion
      ? new byte[] { 2, 2, 0, 1, 25, 0, 1, 1, 16, 0, 2, 1, 2, 0 }
      : new byte[] { 2, 0, 0, 1, (byte) 130, 0, 1, 1, 14, 0 };
    if (
      g.writeCharacteristic(
        cp,
        cmd,
        BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
      ) != BluetoothStatusCodes.SUCCESS
    ) retry("Start failed");
  }

  final BluetoothGattCallback cb = new BluetoothGattCallback() {
    public void onConnectionStateChange(BluetoothGatt c, int code, int status) {
      if (
        checkSelfPermission(android.Manifest.permission.BLUETOOTH_CONNECT) !=
        android.content.pm.PackageManager.PERMISSION_GRANTED
      ) return;
      if (c != g) return;
      if (code != 0 || status == 0) {
        retry("Disconnected");
        return;
      }
      if (status == 2) {
        set("Starting H10");
        if (!c.requestMtu(232)) c.discoverServices();
      }
    }

    public void onMtuChanged(BluetoothGatt c, int mtu, int code) {
      if (
        checkSelfPermission(android.Manifest.permission.BLUETOOTH_CONNECT) !=
        android.content.pm.PackageManager.PERMISSION_GRANTED
      ) return;
      if (c == g && stage == 0) {
        stage = 1;
        c.discoverServices();
      }
    }

    public void onServicesDiscovered(BluetoothGatt c, int code) {
      if (c != g) return;
      BluetoothGattService p = c.getService(id("80")),
        s = c.getService(id("180d"));
      if (code != 0 || p == null || s == null) {
        retry("Waiting for services");
        return;
      }
      cp = p.getCharacteristic(id("81"));
      data = p.getCharacteristic(id("82"));
      hr = s.getCharacteristic(id("2a37"));
      stage = 2;
      subscribe(hr, false);
    }

    public void onDescriptorWrite(
      BluetoothGatt c,
      BluetoothGattDescriptor d,
      int code
    ) {
      if (c != g) return;
      if (code != 0) {
        retry("Bluetooth setup " + code);
        return;
      }
      if (stage == 2) {
        stage++;
        subscribe(cp, true);
      } else if (stage == 3) {
        stage++;
        subscribe(data, false);
      } else if (stage == 4) {
        stage++;
        startStream(false);
      }
    }

    public void onCharacteristicChanged(
      BluetoothGatt c,
      BluetoothGattCharacteristic characteristic,
      byte[] b
    ) {
      if (c != g) return;
      if (characteristic == cp && b.length >= 4) {
        if (b[3] != 0 && b[3] != 6) {
          retry("H10 response " + b[3]);
          return;
        }
        if (b[2] == 0 && stage == 5) {
          stage++;
          startStream(true);
        }
        return;
      }
      if (characteristic == hr && b.length >= 2) {
        heart(b);
        return;
      }
      if (characteristic == data && b.length >= 10) frame(b);
    }
  };

  void heart(byte[] b) {
    int i = (b[0] & 1) == 0 ? 2 : 3;
    if (b.length < i) return;
    long ms = System.currentTimeMillis();
    lastHR = now();
    rows[1]
      .append(ts(ms))
      .append(';')
      .append(i == 2 ? b[1] & 255 : u16(b, 1))
      .append('\n');
    if ((b[0] & 8) != 0) i += 2;
    if ((b[0] & 16) != 0) while (i + 1 < b.length) {
      rows[2]
        .append(ts(ms))
        .append(';')
        .append(Samples.rrMillis(b, i))
        .append('\n');
      i += 2;
    }
  }

  void frame(byte[] b) {
    boolean e = b[0] == 0;
    if (!e && b[0] != 2) return;
    int stride = e ? 3 : 6;
    if ((e && b[9] != 0) || (!e && b[9] != 1)) {
      retry("Unsupported format " + b[9]);
      return;
    }
    int count = (b.length - 10) / stride;
    if (count == 0 || (b.length - 10) % stride != 0) return;
    long ns = 0;
    for (int j = 8; j >= 1; j--) ns = (ns << 8) | (b[j] & 255L);
    long prev = e ? prevE : prevA;
    double dt = e ? 1e9 / 130 : 4e7;
    if (ns <= prev) return;
    if (prev > 0 && (ns - prev) / count < dt * 1.01) dt =
      (ns - prev) / (double) count;
    if (anchor == 0) {
      anchor = ns;
      wall = System.currentTimeMillis();
    }
    if (e) {
      if (last == 0) {
        prefs.edit().putString("strap", g.getDevice().getAddress()).apply();
        set("Recording · " + name);
      }
      last = now();
      prevE = ns;
      if (end == 0) first = now();
    } else {
      lastMotion = now();
      prevA = ns;
    }
    StringBuilder out = rows[e ? 0 : 3];
    for (int j = 0; j < count; j++) {
      int i = 10 + j * stride;
      long sample = ns - Math.round((count - j - 1) * dt);
      long ms = wall + (sample - anchor) / 1000000;
      out.append(ts(ms)).append(';').append(sample).append(';');
      if (e) {
        end = ms;
        out.append(ms).append(';').append(Samples.ecg(b, i));
      } else out
        .append((short) u16(b, i))
        .append(';')
        .append((short) u16(b, i + 2))
        .append(';')
        .append((short) u16(b, i + 4));
      out.append('\n');
    }
  }

  long retryTime;

  void flush() {
    if (end == 0) return;
    try {
      JSONObject body = new JSONObject().put("end", end);
      int i = 0;
      for (String key : new String[] { "ECG", "HR", "RR", "ACC" })
        body.put(key, rows[i++].toString());
      long stamp = end;
      end = 0;
      rows = empty();
      encoding++;
      encoder.execute(() -> {
        try {
          Pending.Batch batch = new Pending.Batch(stamp, body.toString());
          h.post(() -> {
            if (!alive) return;
            encoding--;
            if (queue.offer(batch)) problem =
              "Buffer full · oldest pending batch evicted";
            if (!busy && now() >= retryTime) send();
            else {
              cloud = queue.size() + " / " + Pending.LIMIT + " pending";
              set(state);
            }
          });
        } catch (Exception ex) {
          h.post(() -> {
            if (!alive) return;
            encoding--;
            problem = "Could not encode ECG batch";
            set(state);
            if (paused && encoding == 0 && queue.isEmpty()) stopSelf();
          });
        }
      });
    } catch (JSONException ex) {
      throw new IllegalStateException(ex);
    }
  }

  void send() {
    if (busy || queue.isEmpty()) return;
    busy = true;
    Pending.Batch body = queue.peek();
    network.execute(() -> {
      PowerManager.WakeLock lock = getSystemService(
        PowerManager.class
      ).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "H10ECG:upload");
      lock.acquire(35000);
      try {
        upload(body);
        h.post(() -> {
          if (!alive) return;
          busy = false;
          queue.acknowledge(body);
          retryTime = 0;
          cloud = "Uploaded through " + ts(body.end).substring(11, 19);
          set(state);
          if (!queue.isEmpty()) send();
          else if (paused && encoding == 0) stopSelf();
        });
      } catch (Exception ex) {
        h.post(() -> {
          busy = false;
          retryTime = now() + 15000;
          cloud =
            "Upload delayed · " +
            queue.size() +
            " / " +
            Pending.LIMIT +
            " pending";
          set(state);
        });
      } finally {
        if (lock.isHeld()) lock.release();
      }
    });
  }

  void upload(Pending.Batch body) throws Exception {
    String origin = Config.origin(prefs.getString("origin", ""));
    String token = Config.token(prefs, origin);
    HttpURLConnection con = (HttpURLConnection) new URL(
      origin + "/api/data"
    ).openConnection();
    try {
      con.setConnectTimeout(10000);
      con.setReadTimeout(15000);
      con.setInstanceFollowRedirects(false);
      con.setRequestMethod("POST");
      con.setDoOutput(true);
      con.setRequestProperty("Authorization", "Bearer " + token);
      con.setRequestProperty("Content-Type", "application/json");
      byte[] bytes = new JSONObject()
        .put(
          "packed",
          android.util.Base64.encodeToString(
            body.gzip,
            android.util.Base64.NO_WRAP
          )
        )
        .toString()
        .getBytes("UTF-8");
      con.setFixedLengthStreamingMode(bytes.length);
      try (OutputStream os = con.getOutputStream()) {
        os.write(bytes);
      }
      int code = con.getResponseCode();
      if (code != 200) throw new HttpRetryException("Upload", code);
      try (InputStream is = con.getInputStream()) {
        if (
          !new JSONObject(new String(is.readAllBytes(), "UTF-8")).getBoolean(
            "ok"
          )
        ) throw new IOException();
      }
    } finally {
      con.disconnect();
    }
  }
}
