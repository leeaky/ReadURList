import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkPdfText, MAX_PDF_TEXT_CHARS, sendWithPdfText } from "./pdf-upload.ts";

type Result = { ok: true } | { ok: false; error: string };

function form(file?: File): FormData {
  const data = new FormData();
  if (file) data.set("pdf", file);
  return data;
}

const pdfFile = (type = "application/pdf") => new File(["%PDF-"], "paper.pdf", { type });

/** Runs one upload, keeping what reached the server action. */
async function run(data: FormData, extract: (file: File) => Promise<string>, fail = false) {
  const sent: FormData[] = [];
  const result = await sendWithPdfText<Result>(
    data,
    async (fd) => {
      sent.push(fd);
      if (fail) throw new Error("Failed to fetch");
      return { ok: true };
    },
    extract,
  );
  return { result, sent };
}

describe("checkPdfText", () => {
  it("takes text up to the cap", () => {
    assert.deepEqual(checkPdfText("a".repeat(MAX_PDF_TEXT_CHARS)), {
      ok: true,
      text: "a".repeat(MAX_PDF_TEXT_CHARS),
    });
  });

  it("refuses text over the cap", () => {
    assert.deepEqual(checkPdfText("a".repeat(MAX_PDF_TEXT_CHARS + 1)), {
      ok: false,
      error: "This PDF has more than 1,000,000 characters of text, which is too long to upload.",
    });
  });

  it("refuses a PDF with no text", () => {
    assert.deepEqual(checkPdfText("  \n "), {
      ok: false,
      error: "The PDF has no text to read. A scanned PDF won't work.",
    });
  });

  it("drops NUL characters, which the database refuses", () => {
    assert.deepEqual(checkPdfText("a\u0000b"), { ok: true, text: "ab" });
  });

  it("counts a line break sent as CRLF once, as the browser did", () => {
    const sent = "a\r\n".repeat(MAX_PDF_TEXT_CHARS / 2) + "b";
    assert.equal(checkPdfText(sent.slice(0, -1)).ok, true);
  });
});

describe("sendWithPdfText", () => {
  it("sends the PDF's text and not the file", async () => {
    const { result, sent } = await run(form(pdfFile()), async () => " the text ");
    assert.deepEqual(result, { ok: true });
    assert.equal(sent[0].get("pdf"), null);
    assert.equal(sent[0].get("pdf_text"), "the text");
  });

  it("sends pasted text as it is", async () => {
    const data = new FormData();
    data.set("body", "pasted");
    const { sent } = await run(data, async () => assert.fail("nothing to read"));
    assert.equal(sent[0].get("body"), "pasted");
    assert.equal(sent[0].get("pdf_text"), null);
  });

  for (const [name, file, extract, error] of [
    ["a file that isn't a PDF", pdfFile("text/plain"), async () => "x", /^Upload a PDF file\.$/],
    [
      "an unreadable PDF",
      pdfFile(),
      async () => {
        throw new Error("Invalid PDF structure.");
      },
      /^Could not read this PDF\. It may be damaged\. If it opens normally, reload the page and try again\.$/,
    ],
    ["a scan with no text", pdfFile(), async () => "", /no text to read/],
    ["too much text", pdfFile(), async () => "a".repeat(MAX_PDF_TEXT_CHARS + 1), /too long/],
  ] as const) {
    it(`says why and sends nothing for ${name}`, async () => {
      const { result, sent } = await run(form(file), extract);
      assert.equal(result.ok, false);
      assert.match((result as { error: string }).error, error);
      assert.equal(sent.length, 0);
    });
  }

  it("turns a thrown action into a message", async () => {
    const { result } = await run(form(pdfFile()), async () => "text", true);
    assert.deepEqual(result, { ok: false, error: "Could not save. Try again, and reload the page if it keeps failing." });
  });
});
