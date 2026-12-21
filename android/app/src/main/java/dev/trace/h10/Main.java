package dev.trace.h10;

import android.app.*;
import android.content.*;
import android.os.*;
import android.view.*;
import android.widget.*;

public class Main extends Activity {

  static boolean visible;
  TextView status, upload;
  LinearLayout box;
  Button toggle;
  SharedPreferences prefs;
  final Handler h = new Handler(Looper.getMainLooper());
  String previous = "";

  public void onCreate(Bundle b) {
    super.onCreate(b);
    prefs = getSharedPreferences("auto", 0);
    LinearLayout l = new LinearLayout(this);
    l.setOrientation(LinearLayout.VERTICAL);
    l.setGravity(Gravity.CENTER_VERTICAL);
    l.setPadding(60, 130, 60, 125);
    l.setBackgroundColor(0xfff2f7f6);
    TextView title = new TextView(this);
    title.setText(R.string.heading);
    title.setTextSize(15);
    title.setTextColor(0xff007567);
    l.addView(title);
    status = new TextView(this);
    status.setTextColor(0xff103937);
    status.setTextSize(30);
    status.setPadding(0, 55, 0, 20);
    l.addView(status);
    upload = new TextView(this);
    upload.setTextSize(17);
    upload.setPadding(0, 0, 0, 60);
    l.addView(upload);
    box = new LinearLayout(this);
    box.setOrientation(LinearLayout.VERTICAL);
    l.addView(box);
    toggle = new Button(this);
    toggle.setAllCaps(false);
    toggle.setOnClickListener(v -> {
      if (prefs.getBoolean("on", false)) {
        prefs.edit().putBoolean("on", false).apply();
        startService(new Intent(this, Relay.class).setAction("pause"));
      } else begin();
    });
    l.addView(toggle);
    Button edit = new Button(this);
    edit.setText(R.string.server);
    edit.setAllCaps(false);
    edit.setOnClickListener(v -> setup());
    l.addView(edit);
    setContentView(l);
    if (!prefs.contains("sealed")) {
      setup();
      return;
    }
    if (prefs.getBoolean("on", false)) begin();
  }

  void setup() {
    if (prefs.getBoolean("on", false) || Relay.running) {
      Toast.makeText(
        this,
        "Pause and wait for pending uploads first",
        Toast.LENGTH_LONG
      ).show();
      return;
    }
    LinearLayout form = new LinearLayout(this);
    form.setOrientation(LinearLayout.VERTICAL);
    form.setPadding(42, 20, 42, 20);
    EditText url = new EditText(this);
    url.setSingleLine();
    url.setHint("https://your-dashboard.example");
    url.setText(prefs.getString("origin", ""));
    form.addView(url);
    EditText secret = new EditText(this);
    secret.setInputType(129);
    secret.setSaveEnabled(false);
    secret.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
    secret.setHint("Upload key");
    form.addView(secret);
    AlertDialog dlg = new AlertDialog.Builder(this)
      .setTitle("Private upload destination")
      .setMessage(
        "Only use your own deployment. For first setup, make sure only your own H10 is nearby. Once connected, ECG, heart rate, RR and motion are sent there automatically. For personal review only."
      )
      .setView(form)
      .setPositiveButton("Save", null)
      .setNegativeButton("Cancel", null)
      .create();
    dlg.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
    dlg.show();
    dlg.getButton(-1).setOnClickListener(v -> {
      try {
        Config.save(
          prefs,
          url.getText().toString(),
          secret.getText().toString().trim()
        );
        prefs.edit().remove("strap").apply();
        secret.setText("");
        dlg.dismiss();
      } catch (Exception err) {
        Toast.makeText(
          this,
          "Check the HTTPS URL and 64 lowercase hex characters",
          Toast.LENGTH_LONG
        ).show();
      }
    });
  }

  void begin() {
    if (!prefs.contains("sealed")) {
      setup();
      return;
    }
    if (
      checkSelfPermission("android.permission.BLUETOOTH_SCAN") !=
        android.content.pm.PackageManager.PERMISSION_GRANTED ||
      checkSelfPermission("android.permission.BLUETOOTH_CONNECT") !=
        android.content.pm.PackageManager.PERMISSION_GRANTED
    ) {
      requestPermissions(
        new String[] {
          "android.permission.BLUETOOTH_SCAN",
          "android.permission.BLUETOOTH_CONNECT",
          "android.permission.POST_NOTIFICATIONS",
        },
        7
      );
      return;
    }
    prefs.edit().putBoolean("on", true).apply();
    startForegroundService(new Intent(this, Relay.class));
  }

  public void onRequestPermissionsResult(int n, String[] p, int[] r) {
    super.onRequestPermissionsResult(n, p, r);
    if (r.length > 1 && r[0] == 0 && r[1] == 0) begin();
    else prefs.edit().putBoolean("on", false).apply();
  }

  Runnable tick = new Runnable() {
    public void run() {
      boolean on = prefs.getBoolean("on", false);
      status.setText(on ? Relay.state : "Paused");
      upload.setText(
        on
          ? Relay.detail()
          : "Connect near your H10 to start automatic uploads."
      );
      toggle.setText(on ? "Pause" : "Connect");
      String list = on ? Relay.choices : "";
      if (!list.equals(previous)) {
        previous = list;
        box.removeAllViews();
        if (!list.isEmpty()) for (String line : list.split("\n")) {
          String[] item = line.split(" ");
          Button b = new Button(Main.this);
          b.setText(getString(R.string.sensor, item[0]));
          b.setOnClickListener(v ->
            startService(
              new Intent(Main.this, Relay.class).putExtra("address", item[1])
            )
          );
          box.addView(b);
        }
      }
      h.postDelayed(this, 1000);
    }
  };

  public void onResume() {
    super.onResume();
    visible = true;
    h.post(tick);
  }

  public void onPause() {
    h.removeCallbacks(tick);
    visible = false;
    super.onPause();
  }
}
