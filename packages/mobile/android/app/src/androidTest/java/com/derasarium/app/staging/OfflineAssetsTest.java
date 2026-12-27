package com.derasarium.app.staging;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import android.content.Context;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.IOException;
import java.io.InputStream;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class OfflineAssetsTest {
    @Test
    public void installedAppHasOfflinePlayer() throws IOException {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertEquals("com.derasarium.app.staging", context.getPackageName());
        for (String path : new String[] {"index.html", "covers/competitive-sudoku.webp", "covers/stack-tower.webp"}) {
            try (InputStream input = context.getAssets().open("public/" + path)) {
                assertTrue(input.read() != -1);
            }
        }
    }
}
