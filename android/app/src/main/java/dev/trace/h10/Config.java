package dev.trace.h10;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.*;
import android.util.Base64;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;

final class Config {

  private static final String ALIAS = "trace_upload";

  static String origin(String text) {
    URI u = URI.create(text.trim());
    if (
      !"https".equals(u.getScheme()) ||
      u.getHost() == null ||
      u.getUserInfo() != null ||
      u.getQuery() != null ||
      u.getFragment() != null ||
      (!u.getPath().isEmpty() && !u.getPath().equals("/"))
    ) throw new IllegalArgumentException(
      "Enter an HTTPS origin without a path"
    );
    return "https://" + u.getRawAuthority();
  }

  private static SecretKey key() throws Exception {
    KeyStore store = KeyStore.getInstance("AndroidKeyStore");
    store.load(null);
    if (store.containsAlias(ALIAS)) return (SecretKey) store.getKey(
      ALIAS,
      null
    );
    KeyGenerator gen = KeyGenerator.getInstance("AES", "AndroidKeyStore");
    gen.init(
      new KeyGenParameterSpec.Builder(
        ALIAS,
        KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
      )
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .build()
    );
    return gen.generateKey();
  }

  static void save(
    SharedPreferences p,
    String host,
    String token
  ) throws Exception {
    String origin = origin(host);
    if (!token.matches("[a-f0-9]{64}")) throw new IllegalArgumentException(
      "Enter the 64-character upload key"
    );
    Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
    c.init(Cipher.ENCRYPT_MODE, key());
    c.updateAAD(origin.getBytes(StandardCharsets.UTF_8));
    if (
      !p
        .edit()
        .putString("origin", origin)
        .putString("iv", Base64.encodeToString(c.getIV(), Base64.NO_WRAP))
        .putString(
          "sealed",
          Base64.encodeToString(
            c.doFinal(token.getBytes(StandardCharsets.UTF_8)),
            Base64.NO_WRAP
          )
        )
        .commit()
    ) throw new java.io.IOException();
  }

  static String token(SharedPreferences p, String origin) throws Exception {
    Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
    c.init(
      Cipher.DECRYPT_MODE,
      key(),
      new GCMParameterSpec(128, Base64.decode(p.getString("iv", ""), 0))
    );
    c.updateAAD(origin.getBytes(StandardCharsets.UTF_8));
    return new String(
      c.doFinal(Base64.decode(p.getString("sealed", ""), 0)),
      StandardCharsets.UTF_8
    );
  }
}
