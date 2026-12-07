package ru.shalter.app;

import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Base64InputStream;
import android.webkit.MimeTypeMap;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

@CapacitorPlugin(name = "ShalterDownloads")
public class DownloadsPlugin extends Plugin {
    private static final String RELATIVE_PATH = Environment.DIRECTORY_DOWNLOADS + "/Shalter/";

    @PluginMethod
    public void save(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            JSObject result = new JSObject();
            result.put("unsupported", true);
            call.resolve(result);
            return;
        }
        String name = call.getString("name", "");
        String data = call.getString("data");
        if (name.isEmpty() || name.equals(".") || name.equals("..") || name.contains("/") || name.contains("\\") || data == null) {
            call.reject("Некорректное имя файла");
            return;
        }

        ContentResolver resolver = getContext().getContentResolver();
        Uri uri = null;
        try {
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, name);
            values.put(MediaStore.Downloads.MIME_TYPE, mimeFor(name, call.getString("mime")));
            values.put(MediaStore.Downloads.RELATIVE_PATH, RELATIVE_PATH);
            values.put(MediaStore.Downloads.IS_PENDING, 1);
            uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) throw new IOException("MediaStore insert failed");
            try (Base64InputStream input = new Base64InputStream(
                     new ByteArrayInputStream(data.getBytes(StandardCharsets.US_ASCII)), Base64.DEFAULT);
                 OutputStream output = resolver.openOutputStream(uri)) {
                if (output == null) throw new IOException("MediaStore output unavailable");
                byte[] buffer = new byte[64 * 1024];
                int count;
                while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            }
            values.clear();
            values.put(MediaStore.Downloads.IS_PENDING, 0);
            if (resolver.update(uri, values, null, null) != 1) throw new IOException("MediaStore publish failed");

            String actualName = name;
            try (Cursor cursor = resolver.query(uri, new String[]{MediaStore.Downloads.DISPLAY_NAME}, null, null, null)) {
                if (cursor != null && cursor.moveToFirst()) actualName = cursor.getString(0);
            }
            JSObject result = new JSObject();
            result.put("uri", uri.toString());
            result.put("path", "Загрузки/Shalter/" + actualName);
            call.resolve(result);
        } catch (IOException | RuntimeException error) {
            if (uri != null) {
                try { resolver.delete(uri, null, null); }
                catch (RuntimeException ignored) { }
            }
            call.reject("Не удалось сохранить файл в Загрузки", error);
        }
    }

    @PluginMethod
    public void open(PluginCall call) {
        String rawUri = call.getString("uri", "");
        String name = call.getString("name", "");
        try {
            Uri uri = Uri.parse(rawUri);
            if ("file".equals(uri.getScheme()) && uri.getPath() != null) {
                File folder = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS), "Shalter").getCanonicalFile();
                File file = new File(uri.getPath()).getCanonicalFile();
                if (!folder.equals(file.getParentFile()) || !file.isFile()) {
                    call.resolve(openResult(false));
                    return;
                }
                uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
            } else if (!isShalterDownload(uri)) {
                call.resolve(openResult(false));
                return;
            }

            String mime = mimeFor(name, getContext().getContentResolver().getType(uri));
            Intent view = new Intent(Intent.ACTION_VIEW);
            view.setDataAndType(uri, mime);
            view.setClipData(ClipData.newRawUri(name, uri));
            view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

            // APK остаётся доступен через системное приложение «Загрузки», которое
            // передаёт файл установщику по явному действию пользователя.
            Intent launch = "application/vnd.android.package-archive".equals(mime)
                ? new Intent(DownloadManager.ACTION_VIEW_DOWNLOADS)
                : Intent.createChooser(view, "Открыть с помощью");
            getActivity().runOnUiThread(() -> {
                try {
                    getActivity().startActivity(launch);
                    call.resolve(openResult(true));
                } catch (ActivityNotFoundException | SecurityException error) {
                    call.resolve(openResult(false));
                }
            });
        } catch (IOException | RuntimeException error) {
            call.resolve(openResult(false));
        }
    }

    private boolean isShalterDownload(Uri uri) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || !"content".equals(uri.getScheme())
            || !"media".equals(uri.getAuthority()) || uri.getPathSegments().size() != 3
            || !"downloads".equals(uri.getPathSegments().get(1))) return false;

        String[] columns = {MediaStore.Downloads.RELATIVE_PATH, MediaStore.Downloads.OWNER_PACKAGE_NAME};
        try (Cursor cursor = getContext().getContentResolver().query(uri, columns, null, null, null)) {
            return cursor != null && cursor.moveToFirst() && RELATIVE_PATH.equals(cursor.getString(0))
                && getContext().getPackageName().equals(cursor.getString(1));
        }
    }

    private static JSObject openResult(boolean opened) {
        JSObject result = new JSObject();
        result.put("opened", opened);
        return result;
    }

    private static String mimeFor(String name, String supplied) {
        int dot = name.lastIndexOf('.');
        String extension = dot >= 0 ? name.substring(dot + 1).toLowerCase(Locale.ROOT) : "";
        if ("apk".equals(extension)) return "application/vnd.android.package-archive";
        String known = MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension);
        if (known != null) return known;
        return supplied != null && supplied.contains("/") ? supplied : "application/octet-stream";
    }
}
