package com.derasarium.app.staging;

import android.content.Intent;
import androidx.appcompat.app.AppCompatActivity;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "OnlinePlayer")
public final class OnlinePlayerPlugin extends Plugin {
    @PluginMethod
    public void open(PluginCall call) {
        String tab = call.getString("tab");
        if (!OnlinePlayerActivity.acceptsTab(tab)) {
            call.reject("Choose a valid online tab.", "INVALID_TAB");
            return;
        }

        AppCompatActivity activity = getActivity();
        activity.runOnUiThread(() -> {
            if (!(activity instanceof MainActivity) || activity.isFinishing() || activity.isDestroyed()) {
                call.reject("The online player is unavailable.", "UNAVAILABLE");
                return;
            }
            try {
                Intent intent = new Intent(activity, OnlinePlayerActivity.class);
                intent.putExtra(OnlinePlayerActivity.EXTRA_TAB, tab);
                activity.startActivity(intent);
                call.resolve();
            } catch (RuntimeException error) {
                call.reject("The online player could not open.", "UNAVAILABLE");
            }
        });
    }
}
