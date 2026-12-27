package app.xiaocuicheng.assistant;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.provider.Telephony;
import android.telephony.SmsMessage;

import org.json.JSONException;
import org.json.JSONObject;

public class CcaSmsReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !Telephony.Sms.Intents.SMS_RECEIVED_ACTION.equals(intent.getAction())) {
            return;
        }
        SmsMessage[] messages = Telephony.Sms.Intents.getMessagesFromIntent(intent);
        if (messages == null || messages.length == 0) return;

        String sender = "";
        StringBuilder body = new StringBuilder();
        long timestamp = System.currentTimeMillis();

        for (SmsMessage msg : messages) {
            if (msg == null) continue;
            if (sender.isEmpty() && msg.getDisplayOriginatingAddress() != null) {
                sender = msg.getDisplayOriginatingAddress();
            }
            if (msg.getMessageBody() != null) {
                body.append(msg.getMessageBody());
            }
            if (msg.getTimestampMillis() > 0) {
                timestamp = msg.getTimestampMillis();
            }
        }

        String fullBody = body.toString().trim();
        if (fullBody.isEmpty()) return;

        String senderLabel = sender.isEmpty() ? "未知号码" : sender;
        if (CcaHubPoller.isFilterOtpEnabled(context) && CcaHubPoller.isOtpMessage(senderLabel + " " + fullBody)) {
            return;
        }

        JSONObject event = new JSONObject();
        try {
            event.put("id", "sms-" + timestamp + "-" + Math.abs(fullBody.hashCode() % 10000));
            event.put("source", "sms");
            event.put("app", "短信");
            event.put("title", senderLabel);
            event.put("body", fullBody);
            event.put("timestamp", timestamp);
        } catch (JSONException ignored) {}

        if (!CcaEventStore.addCapturedEventDedup(context, event)) {
            return;
        }
        CcaBridgePlugin.emitCapturedEvent(event);
        final PendingResult pr = goAsync();
        CcaHubPoller.maybeForwardCapturedEvent(context, event, () -> {
            try {
                pr.finish();
            } catch (Exception ignored) {}
        });
    }
}
