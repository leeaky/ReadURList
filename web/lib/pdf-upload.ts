// A PDF is read in the browser and only its text is sent: Vercel refuses a request over 4.5 MB.
export const MAX_PDF_TEXT_CHARS = 1_000_000;

type Failed = { ok: false; error: string };

/** Run in the browser before sending, and again on the server: the text is untrusted (R-0003). */
export function checkPdfText(raw: string): { ok: true; text: string } | Failed {
  // A form sends each line break as CRLF; count it once on both sides. Postgres refuses NUL.
  const text = raw.replace(/\r\n/g, "\n").replace(/\u0000/g, "").trim();
  if (!text) {
    return { ok: false, error: "The PDF has no text to read. A scanned PDF won't work." };
  }
  if (text.length > MAX_PDF_TEXT_CHARS) {
    return {
      ok: false,
      error: "This PDF has more than 1,000,000 characters of text, which is too long to upload.",
    };
  }
  return { ok: true, text };
}

async function extractInBrowser(file: File): Promise<string> {
  const { extractPdfText } = await import("./pdf.ts");
  return extractPdfText(file);
}

/** Swaps a form's PDF for its text, then calls the server action. Every failure comes back as a message. */
export async function sendWithPdfText<R>(
  formData: FormData,
  send: (formData: FormData) => Promise<R>,
  extract: (file: File) => Promise<string> = extractInBrowser,
): Promise<R | Failed> {
  const pdf = formData.get("pdf");
  formData.delete("pdf");
  if (pdf instanceof File && pdf.size > 0) {
    if (pdf.type !== "application/pdf") {
      return { ok: false, error: "Upload a PDF file." };
    }
    let raw: string;
    try {
      raw = await extract(pdf);
    } catch {
      // A damaged file, or the PDF reader itself failed to load.
      return {
        ok: false,
        error: "Could not read this PDF. It may be damaged. If it opens normally, reload the page and try again.",
      };
    }
    const checked = checkPdfText(raw);
    if (!checked.ok) {
      return checked;
    }
    formData.set("pdf_text", checked.text);
  }
  try {
    return await send(formData);
  } catch {
    return { ok: false, error: "Could not save. Try again, and reload the page if it keeps failing." };
  }
}
