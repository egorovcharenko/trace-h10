package dev.trace.h10;

import android.content.*;

public class Boot extends BroadcastReceiver {

  public void onReceive(Context c, Intent i) {
    if (
      c.getSharedPreferences("auto", 0).getBoolean("on", false) &&
      c.checkSelfPermission("android.permission.BLUETOOTH_CONNECT") ==
        android.content.pm.PackageManager.PERMISSION_GRANTED &&
      c.checkSelfPermission("android.permission.BLUETOOTH_SCAN") ==
        android.content.pm.PackageManager.PERMISSION_GRANTED
    ) c.startForegroundService(new Intent(c, Relay.class));
  }
}
