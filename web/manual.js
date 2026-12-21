import { createHmac } from "node:crypto";
import { list, get } from "@vercel/blob";
export function ticket() {
  const key = process.env.CRON_SECRET;
  if (!key || key.length < 32 || key === process.env.INGEST) throw Error();
  const ts = Date.now();
  return {
    ticket:
      ts +
      "." +
      createHmac("sha256", key)
        .update("full-v1:" + ts)
        .digest("hex"),
  };
}
export async function latestFull() {
  const { blobs } = await list({
    prefix: "derived/full-v1/reports/",
    limit: 1,
  });
  if (!blobs.length) return {};
  const b = await get(blobs[0].pathname, {
    access: "private",
    useCache: false,
  });
  if (!b) throw Error();
  return { report: await new Response(b.stream).json() };
}
