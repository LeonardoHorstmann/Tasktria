// SPDX-License-Identifier: GPL-3.0-only
package org.tasktria.preview;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import android.util.Base64;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.util.Arrays;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class TokenVault {
    private static final String KEY_ALIAS = "tasktria.github.token.v1";
    private static final String STORE = "AndroidKeyStore";
    private static final String CIPHER = "AES/GCM/NoPadding";
    private static final int IV_LENGTH = 12;
    private final Context context;

    TokenVault(Context context) {
        this.context = context.getApplicationContext();
    }

    private AtomicFile file(String profile) throws GeneralSecurityException {
        byte[] hash = MessageDigest.getInstance("SHA-256").digest(profile.getBytes(StandardCharsets.UTF_8));
        String digest = Base64.encodeToString(hash, Base64.NO_WRAP | Base64.NO_PADDING | Base64.URL_SAFE);
        return new AtomicFile(new File(context.getNoBackupFilesDir(), "tasktria-token-" + digest));
    }

    private static synchronized SecretKey key(boolean create) throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance(STORE);
        store.load(null);
        SecretKey existing = (SecretKey) store.getKey(KEY_ALIAS, null);
        if (existing != null) return existing;
        if (!create) throw new GeneralSecurityException("Credential key unavailable");
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE);
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
        return generator.generateKey();
    }

    synchronized void save(String profile, String token) throws GeneralSecurityException, IOException {
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.ENCRYPT_MODE, key(true));
        cipher.updateAAD(profile.getBytes(StandardCharsets.UTF_8));
        byte[] iv = cipher.getIV();
        if (iv.length != IV_LENGTH) throw new GeneralSecurityException("Unsupported GCM IV length");
        byte[] ciphertext = cipher.doFinal(token.getBytes(StandardCharsets.UTF_8));

        AtomicFile file = file(profile);
        FileOutputStream output = file.startWrite();
        try {
            output.write(iv);
            output.write(ciphertext);
            file.finishWrite(output);
        } catch (IOException error) {
            file.failWrite(output);
            throw error;
        }
    }

    synchronized String read(String profile) throws GeneralSecurityException, IOException {
        byte[] encoded;
        try {
            encoded = file(profile).readFully();
        } catch (FileNotFoundException absent) {
            return null;
        }
        if (encoded.length < IV_LENGTH + 16) throw new GeneralSecurityException("Invalid credentials");
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, Arrays.copyOf(encoded, IV_LENGTH)));
        cipher.updateAAD(profile.getBytes(StandardCharsets.UTF_8));
        return new String(cipher.doFinal(encoded, IV_LENGTH, encoded.length - IV_LENGTH), StandardCharsets.UTF_8);
    }

    synchronized void forget(String profile) throws GeneralSecurityException, IOException {
        AtomicFile saved = file(profile);
        saved.delete();
        try (FileInputStream ignored = saved.openRead()) {
            throw new IOException("Credential could not be removed");
        } catch (FileNotFoundException absent) {
            if (saved.getBaseFile().exists()) throw absent;
        }
    }
}
