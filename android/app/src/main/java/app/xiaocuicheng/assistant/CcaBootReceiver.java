package app.xiaocuicheng.assistant;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class CcaBootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            ProactiveAlarmReceiver.rescheduleAll(context);
            CcaHubPoller.scheduleRepeating(context);
        }
    }
}
