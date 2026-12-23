// Web Push using only WebCrypto: RFC 8291 (encryption), RFC 8188 (aes128gcm), RFC 8292 (VAPID).

export interface Subscription { endpoint: string; p256dh: string; auth: string }
export interface VapidKeys { publicKey: string; privateKey: string; subject: string }

type Bytes = Uint8Array<ArrayBuffer>;
const utf8 = (s: string) => new TextEncoder().encode(s) as Bytes;

export function b64urlDecode(s: string): Bytes {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export function b64urlEncode(b: Uint8Array): string {
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

/** Builds a JWK from the raw base64url key pair (public = 65-byte uncompressed point). */
export function toJwk(publicKey: string, privateKey?: string): JsonWebKey {
  const p = b64urlDecode(publicKey);
  return {
    kty: "EC", crv: "P-256", ext: true,
    x: b64urlEncode(p.slice(1, 33)), y: b64urlEncode(p.slice(33, 65)),
    ...(privateKey ? { d: privateKey } : {}),
  };
}

/** `fixed` exists only so the RFC 8291 test vector can be checked. */
export async function encrypt(
  plaintext: string, sub: Pick<Subscription, "p256dh" | "auth">,
  fixed?: { salt: Bytes; keys: { publicKey: CryptoKey; privateKey: CryptoKey } },
): Promise<Bytes> {
  const ecdh = { name: "ECDH", namedCurve: "P-256" };
  const uaPublic = b64urlDecode(sub.p256dh);
  const keys = fixed?.keys ?? (await crypto.subtle.generateKey(ecdh, true, ["deriveBits"]) as CryptoKeyPair);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey) as ArrayBuffer);
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, ecdh, false, []);
  // Cast: Workers' generated types spell this field differently from the runtime.
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey } as any, keys.privateKey, 256));

  const ikm = await hkdf(b64urlDecode(sub.auth), shared, concat(utf8("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, utf8("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, utf8("Content-Encoding: nonce\0"), 12);

  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const body = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce }, key, concat(utf8(plaintext), new Uint8Array([2]))));
  const recordSize = new Uint8Array([0, 0, 16, 0]); // 4096
  return concat(salt, recordSize, new Uint8Array([asPublic.length]), asPublic, body);
}

export async function vapidHeader(endpoint: string, v: VapidKeys, now = Date.now()): Promise<string> {
  const part = (o: object) => b64urlEncode(utf8(JSON.stringify(o)));
  const unsigned = part({ typ: "JWT", alg: "ES256" }) + "." +
    part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: v.subject });
  const alg = { name: "ECDSA", namedCurve: "P-256" };
  const key = await crypto.subtle.importKey("jwk", toJwk(v.publicKey, v.privateKey), alg, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(unsigned));
  return `vapid t=${unsigned}.${b64urlEncode(new Uint8Array(sig))}, k=${v.publicKey}`;
}

export async function sendPush(sub: Subscription, payload: object, v: VapidKeys): Promise<Response> {
  return fetch(sub.endpoint, {
    method: "POST",
    redirect: "manual",
    headers: {
      Authorization: await vapidHeader(sub.endpoint, v),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "14400", // keep trying for 4 hours if the phone is offline
      Urgency: "high", // wake a sleeping phone
    },
    body: await encrypt(JSON.stringify(payload), sub),
    signal: AbortSignal.timeout(10_000),
  });
}
