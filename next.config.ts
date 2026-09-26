import type { NextConfig } from "next"

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      {
        // Cross-origin isolation unlocks multi-threaded WebAssembly (SharedArrayBuffer)
        // for the in-browser voice models. "credentialless" still allows CORS-enabled
        // CDNs (jsDelivr, Hugging Face) without them sending CORP headers.
        source: "/:path*",
        headers: [
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Cross-Origin-Embedder-Policy", value: "credentialless" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "microphone=(self), camera=(), geolocation=()" },
        ],
      },
    ]
  },
}

export default nextConfig
