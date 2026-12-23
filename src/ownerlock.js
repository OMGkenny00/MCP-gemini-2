/* ============================================================================
   ownerlock — the implementation behind the generator's passphrase-encrypted,
   private data sets. One feature uses it today:

     • the 💞 Relationships panel's private phrase group (src/storytools.js)

   The data set is AES-256-GCM ciphertext whose key is
   PBKDF2-SHA256(passphrase, salt, iter). The passphrase is NOT in the generator,
   so reading the source (which is public) yields nothing. Only a successful
   decrypt reveals the plaintext.

   "Remember on this device" stores the derived key (never the passphrase) in
   `localStorage["aht.relLockKey"]`, and "forget on this device" clears it.

   The stored value is the raw derived key, never the passphrase.

   API (window.aht.ownerLock):
     cryptoOk()                         → is crypto.subtle usable here?
     b64Dec(str) / b64Enc(u8)           → base64 ↔ bytes
     deriveKey(pass, salt, iter)        → CryptoKey (extractable; encrypt+decrypt)
     decryptText(key, dataB64, ivB64)   → plaintext string (throws on a bad key)
     encrypt(text, pass, {iter,salt})   → a fresh {iter, salt, iv, data} blob
     unlock(blob, pass, remember)       → {ok, text}  (remembers the key on success)
     tryRemembered(blob, {clearOnFail}) → {ok, text}  (uses the remembered key)
     rememberKey(key) / rememberedKey() / forgetKey()
   ========================================================================== */
(function () {
  "use strict";
  if (!window.aht) return;               // loaded right after src/ahtools-core.js
  if (window.aht.ownerLock) return;
  var A = window.aht;

  var KEY_MEM = "aht.relLockKey";        // the derived key (NOT the passphrase)
  var DEFAULT_ITER = 600000;

  function b64Dec(b) {
    try {
      var s = atob(String(b || "")), u = new Uint8Array(s.length);
      for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
      return u;
    } catch (e) { return new Uint8Array(0); }
  }
  function b64Enc(u8) {
    var s = "";
    for (var i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
    return btoa(s);
  }
  function cryptoOk() {
    try { return !!(window.crypto && crypto.subtle && crypto.subtle.importKey) && window.isSecureContext !== false; } catch (e) { return false; }
  }
  function bytes(v) { return (v instanceof Uint8Array) ? v : b64Dec(v); }

  async function deriveKey(passphrase, salt, iter) {
    var base = await crypto.subtle.importKey("raw", new TextEncoder().encode(String(passphrase)), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", hash: "SHA-256", salt: bytes(salt), iterations: iter || DEFAULT_ITER },
      base, { name: "AES-GCM", length: 256 }, true, ["decrypt", "encrypt"]);
  }
  async function decryptText(key, dataB64, ivB64) {
    var pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(ivB64) }, key, bytes(dataB64));
    return new TextDecoder().decode(pt);
  }

  function rememberKey(key) {
    return crypto.subtle.exportKey("raw", key).then(function (raw) {
      try { localStorage.setItem(KEY_MEM, b64Enc(new Uint8Array(raw))); } catch (e) {}
    });
  }
  async function rememberedKey() {
    var b = null;
    try { b = localStorage.getItem(KEY_MEM); } catch (e) {}
    if (!b) return null;
    try { return await crypto.subtle.importKey("raw", b64Dec(b), { name: "AES-GCM", length: 256 }, false, ["decrypt"]); }
    catch (e) { return null; }
  }
  function forgetKey() {
    try { localStorage.removeItem(KEY_MEM); } catch (e) {}
  }

  /* Derive from the passphrase, decrypt, and (optionally) remember the key. */
  async function unlock(blob, passphrase, remember) {
    if (!cryptoOk()) return { ok: false, error: "insecure" };
    try {
      var key = await deriveKey(passphrase, blob.salt, blob.iter);
      var text = await decryptText(key, blob.data, blob.iv);
      if (remember) { try { await rememberKey(key); } catch (e) {} }
      return { ok: true, text: text };
    } catch (e) { return { ok: false, error: "badpass" }; }
  }
  /* Try a remembered key. `clearOnFail` removes a remembered key that this blob can't decrypt
     (the sets share one key, so a key that fails here is stale for every set). */
  async function tryRemembered(blob, opts) {
    if (!cryptoOk()) return { ok: false, error: "insecure" };
    var key = await rememberedKey();
    if (!key) return { ok: false, error: "nokey" };
    try { return { ok: true, text: await decryptText(key, blob.data, blob.iv) }; }
    catch (e) {
      if (opts && opts.clearOnFail) forgetKey();
      return { ok: false, error: "badkey" };
    }
  }

  /* Encrypt `text` under `passphrase`, returning a fresh blob. Reusing `opts.salt` keeps the
     derived key compatible with a remembered one; otherwise a new random salt is generated. */
  async function encrypt(text, passphrase, opts) {
    opts = opts || {};
    var iter = opts.iter || DEFAULT_ITER;
    var salt = opts.salt ? bytes(opts.salt) : crypto.getRandomValues(new Uint8Array(16));
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var key = await deriveKey(passphrase, salt, iter);
    var ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, key, new TextEncoder().encode(String(text))));
    return { iter: iter, salt: b64Enc(salt), iv: b64Enc(iv), data: b64Enc(ct) };
  }

  A.ownerLock = {
    KEY_MEM: KEY_MEM,
    DEFAULT_ITER: DEFAULT_ITER,
    b64Dec: b64Dec,
    b64Enc: b64Enc,
    cryptoOk: cryptoOk,
    deriveKey: deriveKey,
    decryptText: decryptText,
    encrypt: encrypt,
    unlock: unlock,
    tryRemembered: tryRemembered,
    rememberKey: rememberKey,
    rememberedKey: rememberedKey,
    forgetKey: forgetKey
  };
})();
