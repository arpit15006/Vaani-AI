import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { ORT_ASSETS, VAD_ASSETS } from "@/components/vaani/use-voice"

const version = (pkg: string) => JSON.parse(readFileSync(`node_modules/${pkg}/package.json`, "utf8")).version

describe("voice CDN assets", () => {
  it("are pinned to the installed package versions", () => {
    expect(VAD_ASSETS).toContain(`@ricky0123/vad-web@${version("@ricky0123/vad-web")}/`)
    expect(ORT_ASSETS).toContain(`onnxruntime-web@${version("onnxruntime-web")}/`)
  })
})
