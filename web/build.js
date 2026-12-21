import { build } from "esbuild";
import fs from "node:fs";
import { createHash } from "node:crypto";
const projectId = process.env.FIREBASE_PROJECT_ID;
const apiKey = process.env.FIREBASE_API_KEY;
const appId = process.env.FIREBASE_APP_ID;
if (
  !projectId ||
  !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId) ||
  !apiKey ||
  !appId
)
  throw Error(
    "Set FIREBASE_PROJECT_ID, FIREBASE_API_KEY and FIREBASE_APP_ID. See README.",
  );
const config = {
  projectId,
  authDomain: projectId + ".firebaseapp.com",
  apiKey,
  appId,
};
const weights = "models/resnet1d.onnx";
const digest =
  "d5041446b6880f294b006861fecf700fd30c149c6f0f7bcda95af7254db6ec18";
if (!fs.existsSync(weights)) {
  const response = await fetch(
    "https://raw.githubusercontent.com/TenzinDhonyoe/ecg-arrhythmia-mitbih-pvc-pac-classifier/74fd3b14e92d7ba69905c323d812948c4d46e680/artifacts/resnet/resnet1d.onnx",
  );
  if (!response.ok) throw Error("Could not download the pinned model");
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(bytes).digest("hex") !== digest)
    throw Error("Unexpected model digest");
  fs.writeFileSync(weights, bytes);
}
if (
  createHash("sha256").update(fs.readFileSync(weights)).digest("hex") !== digest
)
  throw Error("Unexpected model digest");
await build({
  entryPoints: ["login.js"],
  bundle: true,
  minify: true,
  outfile: "public/login.js",
  define: { FIREBASE_CONFIG: JSON.stringify(config) },
});
