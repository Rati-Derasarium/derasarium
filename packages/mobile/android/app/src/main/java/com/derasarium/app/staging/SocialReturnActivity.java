package com.derasarium.app.staging;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class SocialReturnActivity extends Activity {
    private static final Pattern RETURN_URL = Pattern.compile(
        "derasarium-staging://signin/return[?]ticket=([A-Za-z0-9_-]{43}|cancelled|failed)"
    );

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Intent callback = getIntent();
        String url = callback.getDataString();
        if (Intent.ACTION_VIEW.equals(callback.getAction()) && url != null) {
            Matcher match = RETURN_URL.matcher(url);
            if (match.matches() && OnlinePlayerActivity.receiveSocialReturn(match.group(1))) {
                // Bring the existing player forward without passing the callback through an Intent.
                Intent player = new Intent(this, OnlinePlayerActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                startActivity(player);
            }
        }
        finish();
    }
}
