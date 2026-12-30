/**
 * The plan's text out of the uploaded PDF. pdfjs-dist ships as ESM, so it is
 * imported lazily: Jest unit tests of the service never load it.
 */
export async function extractPdfText(
  buffer: Buffer,
  maxChars = 60_000,
): Promise<string> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await getDocument({
    data: new Uint8Array(buffer),
    isEvalSupported: false,
    useSystemFonts: true,
  }).promise;
  try {
    const pages: string[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      pages.push(
        content.items
          .map((item) => ('str' in item ? item.str : ''))
          .join(' ')
          .trim(),
      );
    }
    return pages
      .join('\n')
      .replace(/[ \t]+/g, ' ')
      .trim()
      .slice(0, maxChars);
  } finally {
    await doc.destroy();
  }
}
