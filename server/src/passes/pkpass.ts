import forge from "node-forge";
import { zipSync, strToU8 } from "fflate";
import { createHash } from "node:crypto";

export interface PassFiles {
  /** pass.json object */
  pass: Record<string, unknown>;
  /** image files: name -> bytes (icon.png, icon@2x.png, logo.png, thumbnail.png …) */
  images: Record<string, Uint8Array>;
}

export interface Signer {
  certPem: string;
  keyPem: string;
  keyPassphrase?: string;
  wwdrPem: string;
}

const sha1Hex = (data: Uint8Array) => createHash("sha1").update(data).digest("hex");

/** Builds manifest.json for the given files (Wallet requires SHA-1 hashes here). */
export function buildManifest(files: Record<string, Uint8Array>): Record<string, string> {
  const manifest: Record<string, string> = {};
  for (const [name, data] of Object.entries(files)) manifest[name] = sha1Hex(data);
  return manifest;
}

/** Detached PKCS#7 signature over manifest.json, signed by the Pass Type ID cert, chained to Apple WWDR. */
export function signManifest(manifest: Uint8Array, signer: Signer): Uint8Array {
  const cert = forge.pki.certificateFromPem(signer.certPem);
  const key = signer.keyPassphrase
    ? forge.pki.decryptRsaPrivateKey(signer.keyPem, signer.keyPassphrase)
    : forge.pki.privateKeyFromPem(signer.keyPem);
  if (!key) throw new Error("Could not read pass signing key (wrong passphrase?)");
  const wwdr = forge.pki.certificateFromPem(signer.wwdrPem);

  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(Buffer.from(manifest).toString("binary"));
  p7.addCertificate(cert);
  p7.addCertificate(wwdr);
  p7.addSigner({
    key,
    certificate: cert,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      // @ts-expect-error forge accepts a Date for signingTime
      { type: forge.pki.oids.signingTime, value: new Date() },
    ],
  });
  p7.sign({ detached: true });
  const der = forge.asn1.toDer(p7.toAsn1()).getBytes();
  return Uint8Array.from(Buffer.from(der, "binary"));
}

/** Produces the .pkpass zip bytes. */
export function buildPkpass(files: PassFiles, signer: Signer): Uint8Array {
  const contents: Record<string, Uint8Array> = {
    "pass.json": strToU8(JSON.stringify(files.pass, null, 2)),
    ...files.images,
  };
  const manifestBytes = strToU8(JSON.stringify(buildManifest(contents)));
  const signature = signManifest(manifestBytes, signer);
  return zipSync({ ...contents, "manifest.json": manifestBytes, signature }, { level: 6 });
}
