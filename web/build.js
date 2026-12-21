import { build } from "esbuild";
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
await build({
  entryPoints: ["login.js"],
  bundle: true,
  minify: true,
  outfile: "public/login.js",
  define: { FIREBASE_CONFIG: JSON.stringify(config) },
});
