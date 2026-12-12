// Synthetic test configuration — no real certificates, Team ID or member data.
import forge from "node-forge";

process.env.NODE_ENV = "test";
process.env.PUBLIC_URL = "https://app.example.test";
process.env.APPLE_TEAM_ID = "TEAMID0000";
process.env.PASS_TYPE_IDENTIFIER = "pass.org.example.cathedralknights";
process.env.ROSTER_SYNC_TOKEN = "test-sync-token";
process.env.ADMIN_PASSWORD = "test-admin";
process.env.DEFAULT_ASSEMBLY_NUMBER = "0000";
process.env.PARISH_CALENDAR_ICS_URL = "https://parish.example.test/icalendar1.ics";

function selfSigned(cn: string, issuer?: { cert: forge.pki.Certificate; key: forge.pki.rsa.PrivateKey }) {
  const keys = forge.pki.rsa.generateKeyPair(1024);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = String(Math.floor(Math.random() * 1e9));
  cert.validity.notBefore = new Date(Date.now() - 86_400_000);
  cert.validity.notAfter = new Date(Date.now() + 365 * 86_400_000);
  cert.setSubject([{ name: "commonName", value: cn }]);
  cert.setIssuer([{ name: "commonName", value: issuer ? "Test WWDR" : cn }]);
  cert.sign(issuer?.key ?? keys.privateKey, forge.md.sha256.create());
  return { cert, key: keys.privateKey };
}

const wwdr = selfSigned("Test WWDR");
const signer = selfSigned("Pass Type ID: pass.org.example.cathedralknights", wwdr);
process.env.APPLE_WWDR_CERT = forge.pki.certificateToPem(wwdr.cert);
process.env.PASS_SIGNER_CERT = forge.pki.certificateToPem(signer.cert);
process.env.PASS_SIGNER_KEY = forge.pki.privateKeyToPem(signer.key);

import { initConfig } from "../src/config.js";
initConfig(process.env);
