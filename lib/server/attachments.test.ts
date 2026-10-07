import { describe, expect, it } from "vitest"
import { selectToolsForText } from "@/lib/agent/router"
import { excerptFor, pdfText } from "./attachments"

/** A one-page PDF with the given lines of text, built by hand (offsets computed, so it's valid). */
function pdf(lines: string[]): Uint8Array {
  const stream = `BT /F1 12 Tf 72 720 Td ${lines.map((l, i) => `${i ? "0 -16 Td " : ""}(${l.replace(/[()\\]/g, "")}) Tj`).join(" ")} ET`
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ]
  let out = "%PDF-1.4\n"
  const offsets: number[] = []
  objects.forEach((o, i) => {
    offsets.push(out.length)
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return new TextEncoder().encode(out)
}

describe("reading a file", () => {
  it("a PDF's text, page count included", async () => {
    const { pages, text } = await pdfText(pdf(["Service Agreement between Acme and Arpit.", "Payment terms: invoices are paid within 30 days."]))
    expect(pages).toBe(1)
    expect(text).toContain("Payment terms: invoices are paid within 30 days.")
  })

  it("a long text: its opening, then only the parts that answer the question, in order", () => {
    const filler = (n: number) => Array.from({ length: 30 }, () => `Clause ${n} covers general matters of no interest here.`).join(" ")
    const text = ["SERVICE AGREEMENT between Acme Ltd and Arpit Patel.", filler(1), "Payment terms: the client pays each invoice within 30 days of receipt.", filler(2), "Termination: either side may end this with 60 days notice.", filler(3)].join("\n\n")
    const ex = excerptFor(text, "What does the contract say about payment terms?", 600)
    expect(ex.startsWith("SERVICE AGREEMENT")).toBe(true)
    expect(ex).toContain("Payment terms: the client pays each invoice within 30 days")
    expect(ex).not.toContain("Termination")
    expect(ex.length).toBeLessThanOrEqual(600)
    expect(excerptFor("Short.", "anything")).toBe("Short.")
  })

  it("is routed", () => {
    for (const text of ["Summarise the report Neha sent", "What does the contract Rahul sent say about payment terms?", "Read the PDF from HR"]) expect(selectToolsForText(text, ["list_emails", "find_files", "read_attachment"]), text).toContain("read_attachment")
  })
})
