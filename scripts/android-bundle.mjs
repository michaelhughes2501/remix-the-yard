// Builds the signed Google Play bundle (.aab) for The Yard.
//   npm run app:bundle                      -> versionCode 1
//   npm run app:bundle -- 2 1.0.1           -> versionCode 2, versionName 1.0.1
// Needs Android Studio (or the Android SDK with platform 36) and JDK 21, plus
// android/keystore.properties and the upload keystore it names (see MOBILE.md).
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const android = path.join(root, "android");
const [versionCode = "1", versionName = "1.0.0"] = process.argv.slice(2);
const isWindows = process.platform === "win32";

function run(cmd, args, cwd) {
  const result = spawnSync(cmd, args, { cwd, stdio: "inherit", shell: isWindows });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (!/^\d+$/.test(versionCode)) {
  console.error(`versionCode must be a whole number, got "${versionCode}"`);
  process.exit(1);
}
if (!existsSync(path.join(android, "keystore.properties"))) {
  console.error("android/keystore.properties is missing, so the bundle would be unsigned. See MOBILE.md.");
  process.exit(1);
}

run("npx", ["vite", "build", "--mode", "android"], root);
run("npx", ["cap", "sync", "android"], root);
run(isWindows ? "gradlew.bat" : "./gradlew", [
  "bundleRelease",
  `-PappVersionCode=${versionCode}`,
  `-PappVersionName=${versionName}`,
], android);
console.log("\nSigned bundle: android/app/build/outputs/bundle/release/app-release.aab");
