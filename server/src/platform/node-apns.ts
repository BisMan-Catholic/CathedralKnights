import http2 from "node:http2";
import { config } from "../config.js";
import { apnsHost, apnsReason, type ApnsTransport, type PushResult } from "../push/apns.js";

/** APNs over node:http2 (Docker / local). mTLS uses the Pass Type ID certificate + key. */
export const nodeApns: ApnsTransport = {
  sendMany({ production, mtls, tokens, headers, body }) {
    if (!tokens.length) return Promise.resolve([]);
    const w = config.wallet;
    const tls = mtls ? { cert: w.signerCert, key: w.signerKey, passphrase: w.signerKeyPassphrase } : {};
    return new Promise((resolve) => {
      const client = http2.connect(apnsHost(production), tls);
      const results: PushResult[] = [];
      let pending = tokens.length;
      const done = () => {
        if (--pending === 0) {
          client.close();
          resolve(results);
        }
      };
      client.on("error", (err) => {
        const seen = new Set(results.map((r) => r.token));
        for (const t of tokens) if (!seen.has(t)) results.push({ token: t, status: 0, reason: String(err) });
        client.destroy();
        resolve(results);
      });
      for (const token of tokens) {
        const req = client.request({ ":method": "POST", ":path": `/3/device/${token}`, ...headers });
        let status = 0;
        let data = "";
        req.on("response", (h) => (status = Number(h[":status"])));
        req.on("data", (c) => (data += c));
        req.on("end", () => {
          results.push({ token, status, reason: apnsReason(data) });
          done();
        });
        req.on("error", (e) => {
          results.push({ token, status: 0, reason: String(e) });
          done();
        });
        req.end(body);
      }
    });
  },
};
