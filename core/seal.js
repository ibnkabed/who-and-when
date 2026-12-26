// Signed, short-lived notes between the people of one circle. A note passes through
// browsers and agents, so each person signs with a key only their own server holds:
// nobody on the way can change a note, and no member can write one in another's name.

const text = new TextEncoder();
const encode = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const decode = (value) => Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));

/** A new key pair as two short strings: `secret` stays on the person's server. */
export async function newKeys() {
  const pair = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  return { secret: encode(await crypto.subtle.exportKey("pkcs8", pair.privateKey)), publicKey: encode(await crypto.subtle.exportKey("raw", pair.publicKey)) };
}

/** note: {type, from, expires, body} */
export async function seal(secret, note) {
  const key = await crypto.subtle.importKey("pkcs8", decode(secret), "Ed25519", false, ["sign"]);
  const payload = encode(text.encode(JSON.stringify(note)));
  return `${payload}.${encode(await crypto.subtle.sign("Ed25519", key, text.encode(payload)))}`;
}

/** What a note says, before anyone has checked who wrote it. Good only for finding the way. */
export function peek(sealed) {
  try { return JSON.parse(new TextDecoder().decode(decode(String(sealed).split(".")[0]))).body || {}; } catch { return {}; }
}

/** The note as {from, ...body}, or null when it is forged, of another type, or too old. */
export async function open(members, type, sealed, now) {
  try {
    const [payload, signature, extra] = String(sealed).split(".");
    const note = JSON.parse(new TextDecoder().decode(decode(payload)));
    const sender = members.find((member) => member.id === note.from);
    if (extra !== undefined || !sender || note.type !== type || !(note.expires >= now)) return null;
    const key = await crypto.subtle.importKey("raw", decode(sender.publicKey), "Ed25519", false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", key, decode(signature), text.encode(payload)) ? { ...note.body, from: note.from } : null;
  } catch {
    return null;
  }
}
