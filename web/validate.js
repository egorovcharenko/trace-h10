import { gunzipSync } from "node:zlib";
const columns = { ECG: 4, HR: 2, RR: 2, ACC: 5 };
export function parseUpload(request) {
  const d = request?.packed
    ? JSON.parse(
        gunzipSync(Buffer.from(request.packed, "base64"), {
          maxOutputLength: 2000000,
        }),
      )
    : request;
  if (
    !d ||
    !Number.isSafeInteger(d.end) ||
    d.end < 1e12 ||
    d.end > Date.now() + 300000 ||
    typeof d.ECG !== "string" ||
    !d.ECG.trim()
  )
    throw Error();
  for (const [kind, value] of Object.entries(d)) {
    if (kind === "end") continue;
    if (!Object.hasOwn(columns, kind) || typeof value !== "string")
      throw Error();
    if (!value.trim()) continue;
    const rows = value.trim().split("\n");
    if (rows.length > { ECG: 12000, ACC: 3000, HR: 300, RR: 600 }[kind])
      throw Error();
    let prev = -1n;
    for (const line of rows) {
      const r = line.trim().split(";");
      if (
        r.length !== columns[kind] ||
        !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}$/.test(r[0]) ||
        !Number.isFinite(Date.parse(r[0])) ||
        !r.slice(1).every((x) => /^-?\d{1,20}$/.test(x))
      )
        throw Error();
      if (kind === "ECG" || kind === "ACC") {
        const ns = BigInt(r[1]);
        if (ns <= prev) throw Error();
        prev = ns;
      }
    }
  }
  return d;
}
