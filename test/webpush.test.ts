import assert from "node:assert/strict";
import test from "node:test";
import { b64urlDecode, b64urlEncode, encrypt, toJwk, vapidHeader } from "../src/webpush.ts";
// @ts-ignore
import { makeVapidKeys } from "../scripts/keys.mjs";

test("encryption matches the RFC 8291 example", async () => {
  const pub = "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8";
  const priv = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw";
  const alg = { name: "ECDH", namedCurve: "P-256" };
  const out = await encrypt("When I grow up, I want to be a watermelon", {
    p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
    auth: "BTBZMqHH6r4Tts7J_aSIgg",
  }, {
    salt: b64urlDecode("DGv6ra1nlYgDCS1FRnbzlw"),
    keys: {
      publicKey: await crypto.subtle.importKey("jwk", toJwk(pub), alg, true, []),
      privateKey: await crypto.subtle.importKey("jwk", toJwk(pub, priv), alg, false, ["deriveBits"]),
    },
  });
  assert.equal(b64urlEncode(out),
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
});

test("VAPID token is signed and addressed to the push service", async () => {
  const k = await makeVapidKeys();
  const header = await vapidHeader("https://push.example/abc", { ...k, subject: "https://app.example" });
  const [, h, p, s] = header.match(/^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=/)!;
  const claims = JSON.parse(new TextDecoder().decode(b64urlDecode(p)));
  assert.equal(claims.aud, "https://push.example");
  assert.ok(claims.exp * 1000 - Date.now() < 86_400_000);
  const key = await crypto.subtle.importKey("jwk", toJwk(k.publicKey), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  assert.ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, b64urlDecode(s), new TextEncoder().encode(`${h}.${p}`)));
});
