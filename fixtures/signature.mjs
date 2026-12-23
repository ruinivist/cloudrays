/*
 * Timestamp + exact body bytes -> disposable Ed25519 signature.
 * Keep the signed body separate so callers can test tampering.
 */
const { privateKey, publicKey } = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
export const publicKeyHex = Buffer.from(await crypto.subtle.exportKey("raw", publicKey)).toString("hex");

/** Sign the original body, including any non-ASCII text. */
export async function signedHeaders(body, timestamp = Math.floor(Date.now() / 1000)) {
  const bytes = new TextEncoder().encode(String(timestamp) + body);
  const signature = await crypto.subtle.sign("Ed25519", privateKey, bytes);
  return { "X-Signature-Timestamp": String(timestamp), "X-Signature-Ed25519": Buffer.from(signature).toString("hex") };
}
