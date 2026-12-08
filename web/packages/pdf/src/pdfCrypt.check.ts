// Checks the PDF security primitives (pdfCrypt.ts) under Node. Run from web/:
//   npx tsx packages/pdf/src/pdfCrypt.check.ts
// Each primitive is compared with node:crypto on lengths that cross the block boundaries (0, 55, 56,
// 63, 64, 111, 112, 127, 128, 1000 bytes), and the RC4 and AES cases are the published test vectors
// (RC4 from Wikipedia's examples; AES from FIPS 197, appendix C). The standard handler is checked
// separately in pdf.check.ts, on PDFs built there and read back with openPdf.

import { createCipheriv, createDecipheriv, createHash, createHmac } from "node:crypto";
import { aesCbcDecrypt, aesCbcEncrypt, fileKeyOf, hashFor, md5, objectKey, rc4, sha256, sha384, sha512, userEntryOf, type StandardSecurity } from "./pdfCrypt.ts";
import { openPdf } from "./read.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const hex = (b: Uint8Array): string => Buffer.from(b).toString("hex");
const bytesOf = (n: number, seed: number): Uint8Array => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed * 7 + 11) & 255);
const LENGTHS = [0, 1, 55, 56, 63, 64, 111, 112, 127, 128, 1000];

// MD5, SHA-2
for (const n of LENGTHS) {
  const d = bytesOf(n, n);
  check(hex(md5(d)) === createHash("md5").update(d).digest("hex"), `MD5 of ${n} bytes matches node`);
  check(hex(sha256(d)) === createHash("sha256").update(d).digest("hex"), `SHA-256 of ${n} bytes matches node`);
  check(hex(sha384(d)) === createHash("sha384").update(d).digest("hex"), `SHA-384 of ${n} bytes matches node`);
  check(hex(sha512(d)) === createHash("sha512").update(d).digest("hex"), `SHA-512 of ${n} bytes matches node`);
}
void createHmac;

// RC4 test vectors (Wikipedia, "RC4"): the key and the plaintext give the ciphertext
const rc4Cases: [string, string, string][] = [
  ["Key", "Plaintext", "bbf316e8d940af0ad3"],
  ["Wiki", "pedia", "1021bf0420"],
  ["Secret", "Attack at dawn", "45a01f645fc35b383552544b9bf5"],
];
for (const [k, p, c] of rc4Cases) {
  check(hex(rc4(new TextEncoder().encode(k), new TextEncoder().encode(p))) === c, `RC4 vector "${k}" / "${p}"`);
  check(new TextDecoder().decode(rc4(new TextEncoder().encode(k), Buffer.from(c, "hex"))) === p, `RC4 decrypts "${k}" back`);
}

// AES, FIPS 197 appendix C: the plaintext 00112233...ff under the key 000102...
const fipsPlain = Buffer.from("00112233445566778899aabbccddeeff", "hex");
const fipsKey128 = Buffer.from("000102030405060708090a0b0c0d0e0f", "hex");
const fipsKey256 = Buffer.from("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f", "hex");
check(hex(aesCbcEncrypt(fipsKey128, new Uint8Array(16), fipsPlain)) === "69c4e0d86a7b0430d8cdb78070b4c55a", "AES-128 block matches FIPS 197");
check(hex(aesCbcEncrypt(fipsKey256, new Uint8Array(16), fipsPlain)) === "8ea2b7ca516745bfeafc49904b496089", "AES-256 block matches FIPS 197");
check(hex(aesCbcDecrypt(fipsKey256, new Uint8Array(16), Buffer.from("8ea2b7ca516745bfeafc49904b496089", "hex"), false)) === hex(fipsPlain), "AES-256 block decrypts back");

// AES-CBC against node's, with and without padding, for both key sizes
for (const [alg, key] of [
  ["aes-128-cbc", bytesOf(16, 3)],
  ["aes-256-cbc", bytesOf(32, 5)],
] as const) {
  const iv = bytesOf(16, 9);
  for (const n of [16, 32, 48, 256]) {
    const d = bytesOf(n, n + 1);
    const cip = createCipheriv(alg, key, iv);
    cip.setAutoPadding(false);
    const ref = Buffer.concat([cip.update(d), cip.final()]);
    check(hex(aesCbcEncrypt(key, iv, d)) === hex(ref), `${alg} encrypts ${n} bytes like node`);
    check(hex(aesCbcDecrypt(key, iv, ref, false)) === hex(d), `${alg} decrypts ${n} bytes like node`);
  }
  // PKCS #5 padding: node pads a 37-byte message to 48 bytes, and the unpad step takes it off
  const cip = createCipheriv(alg, key, iv);
  const padded = Buffer.concat([cip.update(bytesOf(37, 4)), cip.final()]);
  const back = aesCbcDecrypt(key, iv, padded, true);
  check(back.length === 37 && hex(back) === hex(bytesOf(37, 4)), `${alg} takes off its PKCS #5 padding`);
  void createDecipheriv;
}

// ---- encrypted PDFs, built here and read back ---------------------------------------------
// The file is built with the same key derivation the reader uses (the entries are from the spec's
// algorithms, through pdfCrypt.ts), so this proves the plumbing: strings and streams decrypt, the
// Info and XMP text come back, a page's drawing is read, and a file that needs a password is refused.
// Whether the algorithms themselves are right is proved against files other programs wrote: pdf.js's
// crypt_filters.pdf (R4), empty_protected.pdf and encrypted-attachment.pdf (R6), and the pikepdf files
// in pdf.check.ts's PDF_SAMPLES run.

const te = (s: string): Uint8Array => new TextEncoder().encode(s);
const cat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const hexOf = (b: Uint8Array): string => `<${Buffer.from(b).toString("hex")}>`;
/** PKCS #5 padding, then AES-CBC with a fixed IV, the IV in front (the reader takes it off) */
function aesStream(key: Uint8Array, data: Uint8Array): Uint8Array {
  const iv = bytesOf(16, 55);
  const n = 16 - (data.length % 16);
  const padded = cat(data, new Uint8Array(n).fill(n));
  return cat(iv, aesCbcEncrypt(key, iv, padded));
}

interface Config {
  name: string;
  revision: number;
  /** the stream method the file names */
  method: "rc4" | "aesv2" | "aesv3";
  password: string;
}

function encryptedPdf(c: Config): Uint8Array {
  const id0 = bytesOf(16, 77);
  const P = -4;
  const pw = te(c.password);
  let key: Uint8Array;
  let encryptDict: string;
  let uEntry: Uint8Array;
  let ueEntry: Uint8Array = new Uint8Array(0);
  if (c.revision >= 5) {
    key = bytesOf(32, 9);
    const uValSalt = bytesOf(8, 31);
    const uKeySalt = bytesOf(8, 41);
    uEntry = cat(hashFor(6, pw, uValSalt, new Uint8Array(0)), uValSalt, uKeySalt);
    ueEntry = aesCbcEncrypt(hashFor(6, pw, uKeySalt, new Uint8Array(0)), new Uint8Array(16), key);
    const o = bytesOf(48, 13);
    const oe = bytesOf(32, 17);
    encryptDict = `<< /Filter /Standard /V 5 /R 6 /Length 256 /CF << /StdCF << /CFM /AESV3 /AuthEvent /DocOpen /Length 32 >> >> /StmF /StdCF /StrF /StdCF /O ${hexOf(o)} /U ${hexOf(uEntry)} /OE ${hexOf(oe)} /UE ${hexOf(ueEntry)} /P ${P} >>`;
  } else {
    const n = c.revision === 2 ? 5 : c.method === "aesv2" ? 16 : 16;
    const sec: StandardSecurity = { revision: c.revision, keyBytes: n, o: bytesOf(32, 21), u: new Uint8Array(32), ue: new Uint8Array(0), p: P, id0, encryptMetadata: true };
    // the user entry is set by the user password: with a password, the key is the one the empty password would give
    key = fileKeyOf({ ...sec, o: sec.o });
    if (pw.length > 0) key = fileKeyOf({ ...sec, o: bytesOf(32, 99) });
    uEntry = userEntryOf(c.revision, key, id0);
    if (c.revision >= 3) uEntry = cat(uEntry.subarray(0, 16), bytesOf(16, 3));
    const cf = c.method === "rc4" ? "" : `/CF << /StdCF << /CFM /AESV2 /AuthEvent /DocOpen /Length 16 >> >> /StmF /StdCF /StrF /StdCF `;
    encryptDict = c.revision === 2
      ? `<< /Filter /Standard /V 1 /R 2 /O ${hexOf(bytesOf(32, 21))} /U ${hexOf(uEntry)} /P ${P} >>`
      : `<< /Filter /Standard /V ${c.method === "rc4" ? 2 : 4} /R ${c.revision} /Length 128 ${cf}/O ${hexOf(bytesOf(32, 21))} /U ${hexOf(uEntry)} /P ${P} >>`;
  }
  // an object's strings and its stream, as the reader undoes them: RC4 or AES with the object's own key
  const enc = (num: number, data: Uint8Array): Uint8Array => {
    if (c.revision >= 5) return aesStream(key, data);
    if (c.method === "rc4") return rc4(objectKey(key, num, 0, false), data);
    return aesStream(objectKey(key, num, 0, true), data);
  };
  const title = enc(5, te("Hello, world"));
  const xmp = enc(7, te('<x:xmpmeta><rdf:RDF><rdf:Description><dc:title><rdf:Alt><rdf:li xml:lang="x-default">Drawing &amp; Co</rdf:li></rdf:Alt></dc:title></rdf:Description></rdf:RDF></x:xmpmeta>'));
  const content = enc(4, te("0 0 1 rg 10 10 50 40 re f"));
  const body = (entries: string, data: Uint8Array): Uint8Array => cat(te(`<< ${entries} /Length ${data.length} >>\nstream\n`), data, te("\nendstream"));
  const objs: Uint8Array[] = [
    te("<< /Type /Catalog /Pages 2 0 R /Metadata 7 0 R >>"),
    te("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    te("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R /Resources << >> >>"),
    body("", content),
    te(`<< /Title ${hexOf(title)} /Producer ${hexOf(enc(5, te("Rodeo test")))} >>`),
    te(encryptDict),
    body("/Type /Metadata /Subtype /XML", xmp),
  ];
  const parts: Uint8Array[] = [te("%PDF-1.7\n")];
  objs.forEach((o, i) => parts.push(te(`${i + 1} 0 obj\n`), o, te("\nendobj\n")));
  parts.push(te(`trailer\n<< /Size 8 /Root 1 0 R /Info 5 0 R /Encrypt 6 0 R /ID [${hexOf(id0)} ${hexOf(id0)}] >>\n%%EOF\n`));
  return cat(...parts);
}

async function encryptedChecks(): Promise<void> {
  const configs: Config[] = [
    { name: "R2 RC4 40-bit", revision: 2, method: "rc4", password: "" },
    { name: "R3 RC4 128-bit", revision: 3, method: "rc4", password: "" },
    { name: "R4 AESV2", revision: 4, method: "aesv2", password: "" },
    { name: "R6 AESV3", revision: 6, method: "aesv3", password: "" },
  ];
  for (const c of configs) {
    const doc = await openPdf(encryptedPdf(c));
    const page = await doc.page(0);
    const blue = page.paths.length === 1 && page.paths[0].fill?.b === 1 && page.paths[0].fill?.r === 0;
    check(blue, `${c.name}: the encrypted content stream is decrypted and its blue rectangle is drawn`);
    check(doc.info.title === "Hello, world" && doc.info.producer === "Rodeo test", `${c.name}: the Info strings are decrypted (${doc.info.title})`);
    check(doc.info.xmpTitle === "Drawing & Co", `${c.name}: the XMP title is decrypted and unescaped (${doc.info.xmpTitle})`);
    check(doc.encryption !== null && doc.encryption.handler.includes(`revision ${c.revision}`), `${c.name}: the handler is reported (${doc.encryption?.handler})`);
  }
  // a file that needs a user password is refused with the plain message, for each handler
  for (const c of configs) {
    const msg = await openPdf(encryptedPdf({ ...c, password: "secret" })).then(() => "opened", (e: Error) => e.message);
    check(msg === "this PDF is protected with a password, so it can't be read", `${c.name}: a file with a user password is refused (${msg})`);
  }


}

await encryptedChecks();

console.log(failures === 0 ? "all pdfCrypt checks passed" : `${failures} pdfCrypt check(s) FAILED`);
if (failures > 0) process.exit(1);
