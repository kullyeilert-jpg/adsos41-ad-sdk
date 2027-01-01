// AdsOS 4.1 React Native Security Bridge & `adsos-enc-v1` Protocol Implementation — MIT License
// Supports NativeModules/TurboModule (`AdsosNativeSecurity`) delegation on Android/iOS
// plus pure WebCrypto + BigInt ECC `adsos-enc-v1` (P-256 & X25519 + HKDF-SHA256 +
// AES-256-GCM + Ed25519 key-manifest verification) with zero Node.js stdlib imports
// so Metro / Hermes bundlers compile cleanly.

export const ADSOS_ENC_VERSION = 1;
export const ADSOS_ENC_MEDIA_TYPE = 'application/vnd.adsos.enc.v1+json';
export const ADSOS_ENC_ALG_P256 = 'P256-HKDF-SHA256-AES256GCM';
export const ADSOS_ENC_ALG_X25519 = 'X25519-HKDF-SHA256-AES256GCM';
export const ADSOS_SERVER_TIME_HEADER = 'X-AdsOS-Server-Time-Ms';

export interface MobileSignals {
  is_emulator?: boolean;
  is_rooted?: boolean;
  hook_detected?: boolean;
  sensor_count?: number;
  missing_sensors?: boolean;
  is_simulator?: boolean;
  is_virtualized?: boolean;
  emulator_score_bps?: number;
  emulator_signals?: string[];
  gl_renderer_suspicious?: boolean;
  abi_mismatch?: boolean;
  sensor_static_noise?: boolean;
  thermal_battery_static?: boolean;
  app_crypto_verified?: boolean;
  app_crypto_mode?: string;
  app_crypto_key_id?: string;
  attestation_tier?: string;
  app_access_risk?: string;
  app_bundle_id?: string;
  platform?: string;
}

export interface AppCryptoKey {
  kid: string;
  alg: string;
  pub: string;
  expires_at?: string;
}

export interface AppCryptoConfig {
  version: number;
  active_kid: string;
  keys: AppCryptoKey[];
  manifest_sig_alg?: string;
  manifest_sig_kid?: string;
  manifest_sig?: string;
  spki_pins_sha256?: string[];
  mode: 'off' | 'optional' | 'strict' | string;
}

export interface RequestEnvelopeMeta {
  kid: string;
  alg: string;
  brandId: string;
  appId: string;
  zoneId: string;
  sdkVer: string;
  tsMs: number;
  nonceB64u: string;
  httpMethod: string;
  httpPath: string;
}

export interface RequestWireEnvelope {
  v: number;
  alg: string;
  kid: string;
  brand_id: string;
  app_id: string;
  zone_id: string;
  sdk_ver: string;
  ts_ms: number;
  nonce: string;
  epk: string;
  ct: string;
}

export interface ResponseWireEnvelope {
  v: number;
  kid: string;
  nonce: string;
  ct: string;
}

export interface DerivedCryptoMaterial {
  sharedZ: Uint8Array;
  salt: Uint8Array;
  prk: Uint8Array;
  reqKey: Uint8Array;
  reqIv: Uint8Array;
  respKey: Uint8Array;
  respIv: Uint8Array;
}

export interface CryptoSession {
  kid: string;
  brandId: string;
  appId: string;
  nonceB64u: string;
  respKey: Uint8Array;
  respIv: Uint8Array;
  nativeSessionId?: string;
  zeroize: () => void;
}

export interface SealedRequestEnvelope {
  envelope: RequestWireEnvelope;
  session: CryptoSession;
  derived?: DerivedCryptoMaterial;
}

export interface NativeSecurityModuleLike {
  collectMobileSignals?: () => Promise<MobileSignals | null>;
  requestAttestation?: (args: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
  verifyKeyManifest?: (args: Record<string, unknown>) => Promise<boolean>;
  sealRequestEnvelope?: (args: Record<string, unknown>) => Promise<{ envelope: RequestWireEnvelope; session_id?: string } | null>;
  openResponseEnvelope?: (args: Record<string, unknown>) => Promise<string | null>;
}

// --- Pure JS RFC 4648 Section 5 base64url (no padding) & hex utilities ---

const B64U_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64U_LOOKUP = (() => {
  const map = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64U_ALPHABET.length; i++) map[B64U_ALPHABET.charCodeAt(i)] = i;
  map['+'.charCodeAt(0)] = 62;
  map['/'.charCodeAt(0)] = 63;
  return map;
})();

export function base64UrlEncode(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += B64U_ALPHABET[(n >> 18) & 63]
      + B64U_ALPHABET[(n >> 12) & 63]
      + B64U_ALPHABET[(n >> 6) & 63]
      + B64U_ALPHABET[n & 63];
  }
  const rem = bytes.length - i;
  if (rem === 1) {
    const n = bytes[i] << 16;
    out += B64U_ALPHABET[(n >> 18) & 63] + B64U_ALPHABET[(n >> 12) & 63];
  } else if (rem === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
    out += B64U_ALPHABET[(n >> 18) & 63] + B64U_ALPHABET[(n >> 12) & 63] + B64U_ALPHABET[(n >> 6) & 63];
  }
  return out;
}

export function base64UrlDecode(encoded: string): Uint8Array {
  const clean = String(encoded || '').trim().replace(/=+$/, '');
  const rem = clean.length % 4;
  if (rem === 1) throw new Error('Invalid base64url length');
  const outLen = Math.floor((clean.length * 3) / 4);
  const out = new Uint8Array(outLen);
  let outIdx = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    const val = code < 128 ? B64U_LOOKUP[code] : -1;
    if (val < 0) throw new Error('Invalid base64url character');
    acc = (acc << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[outIdx++] = (acc >> bits) & 0xff;
    }
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = String(hex || '').trim();
  if (clean.length % 2 !== 0) throw new Error('Odd hex length');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    const val = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(val)) throw new Error('Invalid hex character');
    out[i] = val;
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function utf8Bytes(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

// --- SPKI SHA-256 Pin Validation ---

export function validateSpkiPins(pins?: string[] | null): boolean {
  if (!pins || pins.length === 0) return true;
  for (const raw of pins) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) continue;
    const b64 = trimmed.toLowerCase().startsWith('sha256/')
      ? trimmed.slice('sha256/'.length).trim()
      : trimmed;
    if (!b64) return false;
    try {
      const decoded = base64UrlDecode(b64);
      if (decoded.length !== 32) return false;
    } catch {
      return false;
    }
  }
  return true;
}

// --- Canonical AAD & Manifest Formatting ---

export function buildRequestAadString(meta: RequestEnvelopeMeta): string {
  return [
    'adsos-enc-v1',
    'req',
    meta.kid,
    meta.alg,
    meta.brandId,
    meta.appId,
    meta.zoneId,
    String(meta.tsMs),
    meta.nonceB64u,
    meta.sdkVer,
    String(meta.httpMethod || 'POST').toUpperCase(),
    meta.httpPath,
  ].join('|');
}

export function buildResponseAadString(
  kid: string,
  brandId: string,
  appId: string,
  nonceB64u: string,
  httpStatus: number,
): string {
  return [
    'adsos-enc-v1',
    'resp',
    kid,
    brandId,
    appId,
    nonceB64u,
    String(httpStatus),
  ].join('|');
}

export function buildCanonicalManifestString(config: AppCryptoConfig): string {
  const sortedKeys = [...(config.keys || [])].sort((a, b) => (a.kid < b.kid ? -1 : a.kid > b.kid ? 1 : 0));
  const lines = [
    'adsos-enc-manifest-v1',
    String(config.version ?? ADSOS_ENC_VERSION),
    String(config.active_kid || ''),
    String(config.mode || ''),
  ];
  for (const k of sortedKeys) {
    lines.push(`${k.kid}|${k.alg}|${k.pub}|${k.expires_at || ''}`);
  }
  return lines.join('\n');
}

export function selectActiveAppCryptoKey(config: AppCryptoConfig | null | undefined): AppCryptoKey | null {
  if (!config || !Array.isArray(config.keys)) return null;
  if (String(config.mode || 'off').trim().toLowerCase() === 'off') return null;
  const exact = config.keys.find(
    (k) => k.kid === config.active_kid && (k.alg === ADSOS_ENC_ALG_P256 || k.alg === ADSOS_ENC_ALG_X25519) && Boolean(k.pub),
  );
  if (exact) return exact;
  return config.keys.find((k) => (k.alg === ADSOS_ENC_ALG_P256 || k.alg === ADSOS_ENC_ALG_X25519) && Boolean(k.pub)) || null;
}

// --- Pure WebCrypto + BigInt ECC Primitives (Metro / Hermes / Browser / Node 22 compatible) ---

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('AdsOS security bridge requires native AdsosNativeSecurity module or WebCrypto crypto.subtle');
  }
  return subtle;
}

function getRandomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  if (!globalThis.crypto || typeof globalThis.crypto.getRandomValues !== 'function') {
    throw new Error('AdsOS security bridge requires CSPRNG (crypto.getRandomValues)');
  }
  globalThis.crypto.getRandomValues(out);
  return out;
}

function bytesToBigIntBE(bytes: Uint8Array): bigint {
  let n = 0n;
  for (let i = 0; i < bytes.length; i++) n = (n << 8n) | BigInt(bytes[i]);
  return n;
}

function bigIntToBytesBE(val: bigint, len: number): Uint8Array {
  const out = new Uint8Array(len);
  let v = val;
  for (let i = len - 1; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

function modP(a: bigint, p: bigint): bigint {
  const r = a % p;
  return r >= 0n ? r : r + p;
}

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let res = 1n;
  let b = modP(base, mod);
  let e = exp;
  while (e > 0n) {
    if ((e & 1n) === 1n) res = (res * b) % mod;
    b = (b * b) % mod;
    e >>= 1n;
  }
  return res;
}

function modInv(a: bigint, p: bigint): bigint {
  return modPow(a, p - 2n, p);
}

// Pure BigInt NIST P-256 (secp256r1) ECDH (zero external deps, deterministic scalar support)
const P256_P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
const P256_A = P256_P - 3n;
const P256_B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const P256_GX = 0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n;
const P256_GY = 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n;

type AffinePoint = { x: bigint; y: bigint } | null;

function p256Add(p1: AffinePoint, p2: AffinePoint): AffinePoint {
  if (!p1) return p2;
  if (!p2) return p1;
  if (p1.x === p2.x) {
    if (modP(p1.y + p2.y, P256_P) === 0n) return null;
    const lam = modP((3n * p1.x * p1.x + P256_A) * modInv(2n * p1.y, P256_P), P256_P);
    const x3 = modP(lam * lam - 2n * p1.x, P256_P);
    const y3 = modP(lam * (p1.x - x3) - p1.y, P256_P);
    return { x: x3, y: y3 };
  }
  const lam = modP((p2.y - p1.y) * modInv(p2.x - p1.x, P256_P), P256_P);
  const x3 = modP(lam * lam - p1.x - p2.x, P256_P);
  const y3 = modP(lam * (p1.x - x3) - p1.y, P256_P);
  return { x: x3, y: y3 };
}

function p256ScalarMult(k: bigint, pt: AffinePoint): AffinePoint {
  let r: AffinePoint = null;
  let q = pt;
  let scalar = modP(k, P256_N);
  while (scalar > 0n) {
    if ((scalar & 1n) === 1n) r = p256Add(r, q);
    q = p256Add(q, q);
    scalar >>= 1n;
  }
  return r;
}

function p256IsOnCurve(x: bigint, y: bigint): boolean {
  if (x < 0n || x >= P256_P || y < 0n || y >= P256_P) return false;
  const lhs = modP(y * y, P256_P);
  const rhs = modP(x * x * x + P256_A * x + P256_B, P256_P);
  return lhs === rhs;
}

// Pure BigInt RFC 7748 X25519 Montgomery ladder (zero external deps, Metro/Hermes safe)
const X25519_P = (1n << 255n) - 19n;
const X25519_A24 = 121665n;

function decodeLittleEndian255(bytes32: Uint8Array, clearTopBit: boolean): bigint {
  let n = 0n;
  for (let i = 31; i >= 0; i--) {
    let b = bytes32[i];
    if (clearTopBit && i === 31) b &= 0x7f;
    n = (n << 8n) | BigInt(b);
  }
  return n;
}

function encodeLittleEndian32(val: bigint): Uint8Array {
  const out = new Uint8Array(32);
  let v = modP(val, X25519_P);
  for (let i = 0; i < 32; i++) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

function clampX25519Scalar(seed32: Uint8Array): bigint {
  const s = new Uint8Array(seed32);
  s[0] &= 248;
  s[31] &= 127;
  s[31] |= 64;
  return decodeLittleEndian255(s, false);
}

function x25519ScalarMult(seed32: Uint8Array, peerU32: Uint8Array): Uint8Array {
  const k = clampX25519Scalar(seed32);
  const u = modP(decodeLittleEndian255(peerU32, true), X25519_P);
  let x1 = u;
  let x2 = 1n;
  let z2 = 0n;
  let x3 = u;
  let z3 = 1n;
  let swap = 0n;
  for (let t = 254; t >= 0; t--) {
    const kt = (k >> BigInt(t)) & 1n;
    swap ^= kt;
    if (swap === 1n) {
      [x2, x3] = [x3, x2];
      [z2, z3] = [z3, z2];
    }
    swap = kt;
    const a = modP(x2 + z2, X25519_P);
    const aa = modP(a * a, X25519_P);
    const b = modP(x2 - z2, X25519_P);
    const bb = modP(b * b, X25519_P);
    const e = modP(aa - bb, X25519_P);
    const c = modP(x3 + z3, X25519_P);
    const d = modP(x3 - z3, X25519_P);
    const da = modP(d * a, X25519_P);
    const cb = modP(c * b, X25519_P);
    x3 = modP((da + cb) * (da + cb), X25519_P);
    z3 = modP(x1 * modP((da - cb) * (da - cb), X25519_P), X25519_P);
    x2 = modP(aa * bb, X25519_P);
    z2 = modP(e * modP(aa + X25519_A24 * e, X25519_P), X25519_P);
  }
  if (swap === 1n) {
    [x2, x3] = [x3, x2];
    [z2, z3] = [z3, z2];
  }
  return encodeLittleEndian32(modP(x2 * modInv(z2, X25519_P), X25519_P));
}

const X25519_BASEPOINT = (() => {
  const b = new Uint8Array(32);
  b[0] = 9;
  return b;
})();

async function sha256(data: Uint8Array): Promise<Uint8Array> {
  const buf = await getSubtle().digest('SHA-256', data as BufferSource);
  return new Uint8Array(buf);
}

async function hmacSha256(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const subtle = getSubtle();
  const k = await subtle.importKey(
    'raw',
    key as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await subtle.sign('HMAC', k, data as BufferSource);
  return new Uint8Array(sig);
}

async function hkdfExpandSha256(prk: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const out = new Uint8Array(length);
  let prev: Uint8Array = new Uint8Array(0);
  let off = 0;
  let counter = 1;
  while (off < length) {
    prev = await hmacSha256(prk, concatBytes(prev, info, new Uint8Array([counter++])));
    const take = Math.min(prev.length, length - off);
    out.set(prev.subarray(0, take), off);
    off += take;
  }
  return out;
}

export async function deriveCryptoMaterial(
  epkClientRaw: Uint8Array,
  spkServerRaw: Uint8Array,
  sharedZ: Uint8Array,
  nonceRaw: Uint8Array,
  kid: string,
  appId: string,
): Promise<DerivedCryptoMaterial> {
  const salt = await sha256(concatBytes(epkClientRaw, spkServerRaw, nonceRaw));
  const prk = await hmacSha256(salt, sharedZ);
  const reqMat = await hkdfExpandSha256(prk, utf8Bytes(`adsos4:app-enc:v1:req|${kid}|${appId}`), 44);
  const respMat = await hkdfExpandSha256(prk, utf8Bytes(`adsos4:app-enc:v1:resp|${kid}|${appId}`), 44);
  return {
    sharedZ,
    salt,
    prk,
    reqKey: reqMat.slice(0, 32),
    reqIv: reqMat.slice(32, 44),
    respKey: respMat.slice(0, 32),
    respIv: respMat.slice(32, 44),
  };
}

async function aesGcmEncrypt(
  key: Uint8Array,
  iv: Uint8Array,
  plaintext: Uint8Array,
  aad: Uint8Array,
): Promise<Uint8Array> {
  const subtle = getSubtle();
  const cryptoKey = await subtle.importKey('raw', key as BufferSource, { name: 'AES-GCM' }, false, ['encrypt']);
  const out = await subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: aad as BufferSource, tagLength: 128 },
    cryptoKey,
    plaintext as BufferSource,
  );
  return new Uint8Array(out);
}

async function aesGcmDecrypt(
  key: Uint8Array,
  iv: Uint8Array,
  ctWithTag: Uint8Array,
  aad: Uint8Array,
): Promise<Uint8Array> {
  if (ctWithTag.length < 16) throw new Error('Ciphertext shorter than 16-byte GCM tag');
  const subtle = getSubtle();
  const cryptoKey = await subtle.importKey('raw', key as BufferSource, { name: 'AES-GCM' }, false, ['decrypt']);
  const pt = await subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: aad as BufferSource, tagLength: 128 },
    cryptoKey,
    ctWithTag as BufferSource,
  );
  return new Uint8Array(pt);
}

async function computeEcdhP256(
  serverPubRaw65: Uint8Array,
  deterministicClientD32?: Uint8Array,
): Promise<{ epkRaw: Uint8Array; sharedZ: Uint8Array }> {
  if (serverPubRaw65.length !== 65 || serverPubRaw65[0] !== 0x04) {
    throw new Error('Expected 65-byte uncompressed P-256 server public key');
  }
  const peerX = bytesToBigIntBE(serverPubRaw65.subarray(1, 33));
  const peerY = bytesToBigIntBE(serverPubRaw65.subarray(33, 65));
  if (!p256IsOnCurve(peerX, peerY)) {
    throw new Error('Peer P-256 public key is not on curve');
  }
  if (!deterministicClientD32 && globalThis.crypto?.subtle) {
    try {
      const subtle = globalThis.crypto.subtle;
      const kp = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
      const epkRaw = new Uint8Array(await subtle.exportKey('raw', kp.publicKey));
      const peerKey = await subtle.importKey(
        'raw',
        serverPubRaw65 as BufferSource,
        { name: 'ECDH', namedCurve: 'P-256' },
        false,
        [],
      );
      const bits = await subtle.deriveBits({ name: 'ECDH', public: peerKey }, kp.privateKey, 256);
      return { epkRaw, sharedZ: new Uint8Array(bits) };
    } catch {
      // Fall through to pure BigInt P-256 scalar multiplication.
    }
  }
  let d = deterministicClientD32 ? bytesToBigIntBE(deterministicClientD32) : 0n;
  while (d <= 0n || d >= P256_N) {
    d = modP(bytesToBigIntBE(getRandomBytes(32)), P256_N - 1n) + 1n;
  }
  const pubPt = p256ScalarMult(d, { x: P256_GX, y: P256_GY });
  const sharedPt = p256ScalarMult(d, { x: peerX, y: peerY });
  if (!pubPt || !sharedPt) {
    throw new Error('Invalid P-256 ECDH point at infinity');
  }
  const epkRaw = new Uint8Array(65);
  epkRaw[0] = 0x04;
  epkRaw.set(bigIntToBytesBE(pubPt.x, 32), 1);
  epkRaw.set(bigIntToBytesBE(pubPt.y, 32), 33);
  const sharedZ = bigIntToBytesBE(sharedPt.x, 32);
  return { epkRaw, sharedZ };
}

async function computeEcdhX25519(
  serverPubRaw32: Uint8Array,
  deterministicSeed32?: Uint8Array,
): Promise<{ epkRaw: Uint8Array; sharedZ: Uint8Array }> {
  if (serverPubRaw32.length !== 32) {
    throw new Error('Expected 32-byte raw X25519 server public key');
  }
  const seed = deterministicSeed32 ? new Uint8Array(deterministicSeed32) : getRandomBytes(32);
  if (seed.length !== 32) {
    throw new Error('Expected 32-byte X25519 private seed');
  }
  const epkRaw = x25519ScalarMult(seed, X25519_BASEPOINT);
  const sharedZ = x25519ScalarMult(seed, serverPubRaw32);
  let allZero = 0;
  for (let i = 0; i < 32; i++) allZero |= sharedZ[i];
  if (allZero === 0) throw new Error('Low-order X25519 peer public key rejected');
  return { epkRaw, sharedZ };
}

export async function verifyKeyManifest(
  config: AppCryptoConfig,
  pinnedRootPubRaw: Uint8Array,
): Promise<boolean> {
  if (pinnedRootPubRaw.length !== 32) return false;
  if (!validateSpkiPins(config.spki_pins_sha256)) return false;
  if (String(config.manifest_sig_alg || '').toLowerCase() !== 'ed25519') return false;
  let sigBytes: Uint8Array;
  try {
    sigBytes = hexToBytes(config.manifest_sig || '');
  } catch {
    return false;
  }
  if (sigBytes.length !== 64) return false;
  const msg = utf8Bytes(buildCanonicalManifestString(config));
  if (globalThis.crypto?.subtle) {
    try {
      const pubKey = await globalThis.crypto.subtle.importKey(
        'raw',
        pinnedRootPubRaw as BufferSource,
        { name: 'Ed25519' },
        false,
        ['verify'],
      );
      return await globalThis.crypto.subtle.verify('Ed25519', pubKey, sigBytes as BufferSource, msg as BufferSource);
    } catch {
      return false;
    }
  }
  return false;
}

export async function sealRequestEnvelopeJs(opts: {
  plaintextUtf8: string;
  serverPubB64u: string;
  kid: string;
  alg?: string;
  brandId: string;
  appId: string;
  zoneId: string;
  sdkVer: string;
  httpMethod: string;
  httpPath: string;
  tsMs?: number;
  deterministicClientPrivateRaw?: Uint8Array;
  deterministicNonceRaw?: Uint8Array;
}): Promise<SealedRequestEnvelope> {
  const alg = opts.alg || ADSOS_ENC_ALG_P256;
  const serverPubRaw = base64UrlDecode(opts.serverPubB64u);
  const nonceRaw = opts.deterministicNonceRaw ? new Uint8Array(opts.deterministicNonceRaw) : getRandomBytes(16);
  const nonceB64u = base64UrlEncode(nonceRaw);
  const { epkRaw, sharedZ } =
    alg === ADSOS_ENC_ALG_X25519
      ? await computeEcdhX25519(serverPubRaw, opts.deterministicClientPrivateRaw)
      : await computeEcdhP256(serverPubRaw, opts.deterministicClientPrivateRaw);

  const meta: RequestEnvelopeMeta = {
    kid: opts.kid,
    alg,
    brandId: opts.brandId,
    appId: opts.appId,
    zoneId: opts.zoneId,
    sdkVer: opts.sdkVer,
    tsMs: opts.tsMs ?? Date.now(),
    nonceB64u,
    httpMethod: String(opts.httpMethod || 'POST').toUpperCase(),
    httpPath: opts.httpPath,
  };
  const derived = await deriveCryptoMaterial(epkRaw, serverPubRaw, sharedZ, nonceRaw, meta.kid, meta.appId);
  const aad = utf8Bytes(buildRequestAadString(meta));
  const ctWithTag = await aesGcmEncrypt(derived.reqKey, derived.reqIv, utf8Bytes(opts.plaintextUtf8), aad);

  const envelope: RequestWireEnvelope = {
    v: ADSOS_ENC_VERSION,
    alg: meta.alg,
    kid: meta.kid,
    brand_id: meta.brandId,
    app_id: meta.appId,
    zone_id: meta.zoneId,
    sdk_ver: meta.sdkVer,
    ts_ms: meta.tsMs,
    nonce: nonceB64u,
    epk: base64UrlEncode(epkRaw),
    ct: base64UrlEncode(ctWithTag),
  };

  const respKeyCopy = new Uint8Array(derived.respKey);
  const respIvCopy = new Uint8Array(derived.respIv);
  const session: CryptoSession = {
    kid: meta.kid,
    brandId: meta.brandId,
    appId: meta.appId,
    nonceB64u,
    respKey: respKeyCopy,
    respIv: respIvCopy,
    zeroize() {
      respKeyCopy.fill(0);
      respIvCopy.fill(0);
    },
  };
  return { envelope, session, derived };
}

export async function openResponseEnvelopeJs(
  envelope: ResponseWireEnvelope,
  session: CryptoSession,
  httpStatus: number,
): Promise<string> {
  if (envelope.v !== ADSOS_ENC_VERSION) throw new Error(`Unsupported adsos-enc version: ${envelope.v}`);
  if (envelope.kid !== session.kid) throw new Error('Response kid mismatch');
  if (envelope.nonce !== session.nonceB64u) throw new Error('Response nonce mismatch');
  const ctWithTag = base64UrlDecode(envelope.ct);
  const aad = utf8Bytes(buildResponseAadString(session.kid, session.brandId, session.appId, session.nonceB64u, httpStatus));
  const pt = await aesGcmDecrypt(session.respKey, session.respIv, ctWithTag, aad);
  return new TextDecoder().decode(pt);
}

export async function openRequestEnvelopeForTest(
  envelope: RequestWireEnvelope,
  serverPrivateRaw: Uint8Array,
  serverPubRaw: Uint8Array,
  httpMethod: string,
  httpPath: string,
): Promise<{ plaintextUtf8: string; derived: DerivedCryptoMaterial }> {
  const epkRaw = base64UrlDecode(envelope.epk);
  const nonceRaw = base64UrlDecode(envelope.nonce);
  const ctWithTag = base64UrlDecode(envelope.ct);

  const { sharedZ } =
    envelope.alg === ADSOS_ENC_ALG_X25519
      ? await computeEcdhX25519(epkRaw, serverPrivateRaw)
      : await computeEcdhP256(epkRaw, serverPrivateRaw);

  const derived = await deriveCryptoMaterial(epkRaw, serverPubRaw, sharedZ, nonceRaw, envelope.kid, envelope.app_id);
  const aad = utf8Bytes(
    buildRequestAadString({
      kid: envelope.kid,
      alg: envelope.alg,
      brandId: envelope.brand_id,
      appId: envelope.app_id,
      zoneId: envelope.zone_id,
      sdkVer: envelope.sdk_ver,
      tsMs: envelope.ts_ms,
      nonceB64u: envelope.nonce,
      httpMethod,
      httpPath,
    }),
  );
  const pt = await aesGcmDecrypt(derived.reqKey, derived.reqIv, ctWithTag, aad);
  return { plaintextUtf8: new TextDecoder().decode(pt), derived };
}

export async function sealResponseEnvelopeForTest(opts: {
  plaintextUtf8: string;
  derived: DerivedCryptoMaterial;
  kid: string;
  brandId: string;
  appId: string;
  nonceB64u: string;
  httpStatus: number;
}): Promise<ResponseWireEnvelope> {
  const aad = utf8Bytes(buildResponseAadString(opts.kid, opts.brandId, opts.appId, opts.nonceB64u, opts.httpStatus));
  const ctWithTag = await aesGcmEncrypt(opts.derived.respKey, opts.derived.respIv, utf8Bytes(opts.plaintextUtf8), aad);
  return {
    v: ADSOS_ENC_VERSION,
    kid: opts.kid,
    nonce: opts.nonceB64u,
    ct: base64UrlEncode(ctWithTag),
  };
}

/**
 * React Native TurboModule / NativeModules security bridge (`AdsosNativeSecurity`)
 * with transparent WebCrypto + BigInt ECC `adsos-enc-v1` fallback (Metro/Hermes safe).
 */
export class AdsosSecurityBridge {
  private readonly nativeModule: NativeSecurityModuleLike | null;

  constructor(nativeModule?: NativeSecurityModuleLike | null) {
    if (nativeModule !== undefined) {
      this.nativeModule = nativeModule;
    } else {
      const g = globalThis as Record<string, unknown>;
      const rnModules = (g.__turboModuleProxy
        ? (g.__turboModuleProxy as (name: string) => NativeSecurityModuleLike | null)('AdsosNativeSecurity')
        : null) || ((g.NativeModules as Record<string, NativeSecurityModuleLike> | undefined)?.AdsosNativeSecurity ?? null);
      this.nativeModule = rnModules;
    }
  }

  async collectMobileSignals(): Promise<MobileSignals | null> {
    if (this.nativeModule?.collectMobileSignals) {
      return this.nativeModule.collectMobileSignals();
    }
    return null;
  }

  async requestAttestation(args: {
    platform: string;
    publisherId: string;
    appId: string;
    nonce: string;
    requestHash?: string;
    phase?: string;
    keyId?: string;
  }): Promise<Record<string, unknown> | null> {
    if (this.nativeModule?.requestAttestation) {
      return this.nativeModule.requestAttestation({
        platform: args.platform,
        publisher_id: args.publisherId,
        app_id: args.appId,
        nonce: args.nonce,
        ...(args.requestHash ? { request_hash: args.requestHash } : {}),
        ...(args.phase ? { phase: args.phase } : {}),
        ...(args.keyId ? { key_id: args.keyId } : {}),
      });
    }
    return null;
  }

  async verifyKeyManifest(config: AppCryptoConfig, pinnedRootPubB64u: string): Promise<boolean> {
    if (!validateSpkiPins(config.spki_pins_sha256)) return false;
    if (this.nativeModule?.verifyKeyManifest) {
      return this.nativeModule.verifyKeyManifest({
        canonical_manifest: buildCanonicalManifestString(config),
        app_crypto: config,
        pinned_root_pub_b64u: pinnedRootPubB64u,
      });
    }
    return verifyKeyManifest(config, base64UrlDecode(pinnedRootPubB64u));
  }

  async sealRequest(opts: {
    plaintextUtf8: string;
    serverPubB64u: string;
    kid: string;
    alg?: string;
    brandId: string;
    appId: string;
    zoneId: string;
    sdkVer: string;
    httpMethod: string;
    httpPath: string;
    tsMs?: number;
  }): Promise<SealedRequestEnvelope> {
    if (this.nativeModule?.sealRequestEnvelope) {
      const nativeRes = await this.nativeModule.sealRequestEnvelope({
        plaintext: opts.plaintextUtf8,
        server_pub_b64u: opts.serverPubB64u,
        kid: opts.kid,
        alg: opts.alg || ADSOS_ENC_ALG_P256,
        brand_id: opts.brandId,
        app_id: opts.appId,
        zone_id: opts.zoneId,
        sdk_ver: opts.sdkVer,
        ts_ms: opts.tsMs ?? Date.now(),
        http_method: opts.httpMethod,
        http_path: opts.httpPath,
      });
      if (nativeRes?.envelope) {
        return {
          envelope: nativeRes.envelope,
          session: {
            kid: nativeRes.envelope.kid,
            brandId: nativeRes.envelope.brand_id,
            appId: nativeRes.envelope.app_id,
            nonceB64u: nativeRes.envelope.nonce,
            respKey: new Uint8Array(0),
            respIv: new Uint8Array(0),
            nativeSessionId: nativeRes.session_id || '',
            zeroize() {},
          },
        };
      }
    }
    return sealRequestEnvelopeJs(opts);
  }

  async openResponse(
    envelope: ResponseWireEnvelope,
    session: CryptoSession,
    httpStatus: number,
  ): Promise<string> {
    if (session.nativeSessionId && this.nativeModule?.openResponseEnvelope) {
      const opened = await this.nativeModule.openResponseEnvelope({
        envelope,
        session_id: session.nativeSessionId,
        http_status: httpStatus,
      });
      if (typeof opened === 'string') return opened;
    }
    return openResponseEnvelopeJs(envelope, session, httpStatus);
  }
}
