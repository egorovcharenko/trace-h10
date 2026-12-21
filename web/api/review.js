import { timingSafeEqual } from "node:crypto";
import { review } from "../review.js";
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  const secret = process.env.CRON_SECRET;
  const actual = Buffer.from(req.headers.authorization || "");
  const expected = Buffer.from("Bearer " + secret);
  if (
    !secret ||
    secret.length < 32 ||
    secret === process.env.INGEST ||
    actual.length !== expected.length ||
    !timingSafeEqual(actual, expected)
  )
    return res.status(401).end();
  if (req.method !== "GET") return res.status(405).end();
  try {
    const report = await review();
    if (report.failed) console.error("Segment review incomplete");
    return res.status(report.failed ? 503 : 200).json(report);
  } catch (error) {
    console.error("Review failed", error.name);
    return res.status(503).json({ error: "Review unavailable" });
  }
}
