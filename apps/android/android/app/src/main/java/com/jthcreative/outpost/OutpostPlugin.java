package com.jthcreative.outpost;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.CancellationSignal;
import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * What the live app may ask the phone to do (the page's side is
 * apps/web/src/lib/android.ts). Capacitor only answers the live app's own
 * address, so no other site can call these.
 */
@CapacitorPlugin(name = "Outpost")
public class OutpostPlugin extends Plugin {

    /**
     * Shows Android's own Google account picker and returns Google's ID token.
     * Google won't sign anyone in on a web page inside an app.
     */
    @PluginMethod
    public void googleSignIn(PluginCall call) {
        String clientId = call.getString("clientId", "");
        if (clientId.isEmpty()) {
            call.reject("No Google client id was given.", "failed");
            return;
        }
        GetCredentialRequest request = new GetCredentialRequest.Builder()
            .addCredentialOption(new GetSignInWithGoogleOption.Builder(clientId).build())
            .build();
        CredentialManager.create(getContext()).getCredentialAsync(
            getActivity(),
            request,
            new CancellationSignal(),
            ContextCompat.getMainExecutor(getContext()),
            new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                @Override
                public void onResult(GetCredentialResponse response) {
                    Credential credential = response.getCredential();
                    if (
                        credential instanceof CustomCredential &&
                        GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType())
                    ) {
                        String token = GoogleIdTokenCredential.createFrom(credential.getData()).getIdToken();
                        call.resolve(new JSObject().put("idToken", token));
                    } else {
                        call.reject("Google sent back something unexpected.", "failed");
                    }
                }

                @Override
                public void onError(GetCredentialException e) {
                    String message = String.valueOf(e.getMessage());
                    // Google also reports an app it doesn't recognise (a signing key missing from
                    // Firebase) as "cancelled", with a [16] in the text. That one must be shown.
                    boolean cancelled = e instanceof GetCredentialCancellationException && !message.contains("[16]");
                    call.reject(message, cancelled ? "cancelled" : "failed", e);
                }
            }
        );
    }

    /** Asks where to save a text file, then writes it there. */
    @PluginMethod
    public void saveFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(call.getString("type", "text/plain"))
            .putExtra(Intent.EXTRA_TITLE, call.getString("name", "outpost.txt"));
        startActivityForResult(call, intent, "fileChosen");
    }

    @ActivityCallback
    private void fileChosen(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri uri = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) {
            call.resolve(new JSObject().put("saved", false));
            return;
        }
        execute(() -> {
            try (OutputStream out = getContext().getContentResolver().openOutputStream(uri, "wt")) {
                if (out == null) throw new IOException("The file couldn't be opened.");
                out.write(call.getString("text", "").getBytes(StandardCharsets.UTF_8));
            } catch (IOException | SecurityException e) {
                call.reject("The file couldn't be saved.", "failed", e);
                return;
            }
            call.resolve(new JSObject().put("saved", true));
        });
    }
}
