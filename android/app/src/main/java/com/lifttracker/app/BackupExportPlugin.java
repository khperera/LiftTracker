package com.lifttracker.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.DocumentsContract;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "BackupExport")
public class BackupExportPlugin extends Plugin {
    private static final int MAX_BACKUP_BYTES = 20 * 1024 * 1024;
    private boolean exportInProgress;

    @PluginMethod
    public void saveBackup(PluginCall call) {
        if (exportInProgress) {
            call.reject("A backup save is already in progress.");
            return;
        }
        String filename = call.getString("filename");
        String content = call.getString("content");
        if (filename == null || !filename.matches("[A-Za-z0-9._-]+\\.json") ||
            content == null || content.getBytes(StandardCharsets.UTF_8).length > MAX_BACKUP_BYTES) {
            call.reject("The backup file is invalid or too large.");
            return;
        }

        // Capacitor persists activity-call options twice when the picker opens.
        // Keep the JSON on disk, leaving only a small reference in saved state.
        final File backup;
        try {
            backup = prepareBackup(getContext().getCacheDir(), call.getData(), content);
        } catch (IOException error) {
            call.reject("Could not prepare the backup file.");
            return;
        }

        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/json");
        intent.putExtra(Intent.EXTRA_TITLE, filename);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Uri downloads = DocumentsContract.buildDocumentUri(
                "com.android.externalstorage.documents", "primary:Download");
            intent.putExtra(DocumentsContract.EXTRA_INITIAL_URI, downloads);
        }
        exportInProgress = true;
        try {
            startActivityForResult(call, intent, "handleSaveBackupResult");
        } catch (Exception error) {
            exportInProgress = false;
            backup.delete();
            call.reject("Could not open the Android save dialog.");
        }
    }

    static File prepareBackup(File cacheDir, JSObject options, String content) throws IOException {
        File backup = File.createTempFile("lifttracker-export-", ".json", cacheDir);
        try (OutputStream output = new FileOutputStream(backup)) {
            output.write(content.getBytes(StandardCharsets.UTF_8));
        } catch (IOException error) {
            backup.delete();
            throw error;
        }
        options.remove("content");
        options.put("backupFile", backup.getName());
        return backup;
    }

    @ActivityCallback
    private void handleSaveBackupResult(PluginCall call, ActivityResult result) {
        exportInProgress = false;
        if (call == null) return;
        String backupName = call.getString("backupFile");
        if (backupName == null || !backupName.matches("lifttracker-export-[A-Za-z0-9-]+\\.json")) {
            call.reject("The prepared backup is missing. Please export again.");
            return;
        }
        File backup = new File(getContext().getCacheDir(), backupName);
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            backup.delete();
            call.resolve(new JSObject().put("cancelled", true));
            return;
        }

        Uri destination = result.getData().getData();
        if (destination == null) {
            backup.delete();
            call.reject("Android did not provide a destination for the backup.");
            return;
        }
        execute(() -> {
            try (FileInputStream input = new FileInputStream(backup);
                 OutputStream output = getContext().getContentResolver().openOutputStream(destination, "wt")) {
                if (output == null) throw new IOException("Could not open the selected file");
                byte[] buffer = new byte[8192];
                int count;
                while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            } catch (Exception error) {
                call.reject("Android could not write the selected backup file.");
                return;
            } finally {
                backup.delete();
            }
            call.resolve(new JSObject().put("saved", true));
        });
    }
}
