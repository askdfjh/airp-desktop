/**
 * PU-E3：PDF / DOCX 文本提取。
 * 两个解析库都动态 import，只在用户真的选了这类附件时才下载对应分包。
 */

export type DocumentKind = "pdf" | "docx";

const EMPTY_PDF = "该 PDF 没有可提取的文字（可能是扫描件）";

/** PDF → 纯文本：逐页 getTextContent，页间用空行分隔 */
async function extractPdf(bytes: Uint8Array): Promise<string> {
  const [pdfjs, worker] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default as string;

  const loadingTask = pdfjs.getDocument({ data: bytes });
  const doc = await loadingTask.promise;
  try {
    const pages: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      let text = "";
      for (const item of content.items as Array<{ str?: string; hasEOL?: boolean }>) {
        text += item.str ?? "";
        if (item.hasEOL) text += "\n";
      }
      pages.push(text.trim());
    }
    const joined = pages.filter((p) => p.length > 0).join("\n\n");
    if (!joined.trim()) throw new Error(EMPTY_PDF);
    return joined;
  } finally {
    await loadingTask.destroy();
  }
}

/** DOCX → 纯文本：mammoth extractRawText */
async function extractDocx(bytes: Uint8Array): Promise<string> {
  const mammoth = await import("mammoth");
  const arrayBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const result = await mammoth.extractRawText({ arrayBuffer });
  const text = (result.value ?? "").trim();
  if (!text) throw new Error("该 DOCX 没有可提取的文字");
  return text;
}

export async function extractDocumentText(bytes: Uint8Array, kind: DocumentKind): Promise<string> {
  return kind === "pdf" ? extractPdf(bytes) : extractDocx(bytes);
}
