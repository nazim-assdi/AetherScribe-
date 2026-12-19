import type { CapacitorConfig } from "@capacitor/cli";

// The Android shell loads the same live AetherScribe web app and Node API.
// Override this URL with AETHERSCRIBE_WEB_URL when producing a build for another host.
const webUrl = process.env.AETHERSCRIBE_WEB_URL || "https://aetherscribe-api-srai.onrender.com";

const config: CapacitorConfig = {
  appId: "com.ntech.aetherscribe",
  appName: "AetherScribe",
  webDir: "dist",
  server: {
    url: webUrl,
    cleartext: false,
  },
};

export default config;
