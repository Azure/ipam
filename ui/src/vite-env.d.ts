// Compile-time constant injected by the `define` option in vite.config.js
declare const IPAM_VERSION: string;

// Runtime settings loaded from /env.js in production builds
interface Window {
  env: Record<string, string | undefined>;
}
