package com.lifttracker.app;

import android.os.Bundle;
import android.os.Parcel;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import com.getcapacitor.JSObject;
import java.io.File;
import java.io.FileInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class BackupExportStateTest {
    @Test
    public void largeUnicodeBackupSurvivesWithoutOversizedActivityState() throws Exception {
        StringBuilder text = new StringBuilder("{\"notes\":\"");
        for (int i = 0; i < 150000; i++) text.append("Bench 胸 ");
        text.append("\"}");
        String content = text.toString();
        JSObject options = new JSObject().put("filename", "lifttracker-2026-11-15.json").put("content", content);
        File cacheDir = InstrumentationRegistry.getInstrumentation().getTargetContext().getCacheDir();
        File backup = BackupExportPlugin.prepareBackup(cacheDir, options, content);
        try {
            // Capacitor serializes these options into both of these fields.
            Bundle bundle = new Bundle();
            bundle.putString("capacitorLastPluginCallOptions", options.toString());
            Bundle plugin = new Bundle();
            plugin.putString("_json", options.toString());
            bundle.putBundle("capacitorLastPluginCallBundle", plugin);
            Parcel parcel = Parcel.obtain();
            try {
                bundle.writeToParcel(parcel, 0);
                assertTrue("Backup must not fill Android's Binder transaction", parcel.dataSize() < 4096);
            } finally { parcel.recycle(); }
            assertFalse(options.has("content"));
            ByteArrayOutputStream saved = new ByteArrayOutputStream();
            try (FileInputStream input = new FileInputStream(backup)) {
                byte[] buffer = new byte[8192];
                int count;
                while ((count = input.read(buffer)) != -1) saved.write(buffer, 0, count);
            }
            assertEquals(content, saved.toString(StandardCharsets.UTF_8.name()));
        } finally { backup.delete(); }
    }
}
