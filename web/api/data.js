import { ticket, latestFull } from "../manual.js";
import { parseUpload } from "../validate.js";
import { companion, month, day, readSegment } from "../day.js";
import { gzipSync } from "node:zlib";
import { put } from "@vercel/blob";
import { timingSafeEqual, createHash } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
const jwks = createRemoteJWKSet(
  new URL(
    "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com",
  ),
);
const project = process.env.FIREBASE_PROJECT_ID;
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  const send = (s, j) => res.status(s).json(j);
  const write = req.method === "POST" && req.query.view !== "full",
    key = process.env.INGEST;
  const token = Buffer.from(req.headers.authorization || "");
  if (write) {
    if (
      !key ||
      !/^[0-9a-f]{64}$/.test(key) ||
      token.length !== 71 ||
      !timingSafeEqual(token, Buffer.from("Bearer " + key))
    )
      return send(401, { error: "Sign in required" });
  } else {
    try {
      const value = req.headers.authorization || "";
      if (!project || !value.startsWith("Bearer ")) throw Error();
      const { payload: u } = await jwtVerify(value.slice(7), jwks, {
        algorithms: ["RS256"],
        issuer: "https://securetoken.google.com/" + project,
        audience: project,
        requiredClaims: ["exp", "iat", "sub", "auth_time"],
      });
      if (
        !process.env.OWNER_EMAIL ||
        !u.sub ||
        u.firebase?.sign_in_provider !== "google.com" ||
        u.email_verified !== true ||
        u.email !== process.env.OWNER_EMAIL
      )
        return send(403, { error: "Access denied" });
    } catch {
      return send(401, { error: "Sign in required" });
    }
  }
  try {
    if (req.query.view === "full") {
      if (req.method === "POST") return send(200, ticket());
      if (req.method === "GET") return send(200, await latestFull());
      return send(405, {});
    }
    if (write) {
      let body;
      try {
        body = parseUpload(req.body);
      } catch {
        return send(400, { error: "Invalid sensor data" });
      }
      const data = JSON.stringify(body);
      const path =
        "v1/" +
        (9999999999999 - body.end) +
        "-" +
        createHash("sha256")
          .update(body.ECG.split("\n", 1)[0])
          .digest("hex")
          .slice(0, 20) +
        ".json";
      await put(path, gzipSync(data), {
        access: "private",
        contentType: "application/octet-stream",
        allowOverwrite: true,
        addRandomSuffix: false,
      });
      return send(200, { ok: true });
    }
    if (req.method !== "GET") return send(405, {});
    if (req.query.view === "companion") return send(200, await companion());
    if (req.query.view === "month") return send(200, await month());
    if (req.query.view === "day") return send(200, await day());
    const { id } = req.query;
    if (typeof id !== "string") return send(400, {});
    if (!/^\d{13}-[0-9a-f]{20}\.json$/.test(id)) return send(400, {});
    const data = await readSegment(id);
    return data ? send(200, data) : send(404, {});
  } catch (e) {
    return send(503, { error: "Storage unavailable" });
  }
}
