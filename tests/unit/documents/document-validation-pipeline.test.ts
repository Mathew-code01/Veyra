import { describe, expect, it, vi } from "vitest";

import {
  DefaultDocumentParserRegistry,
  DocumentService,
} from "../../../core/documents/DocumentService";
import { DocumentError, DocumentErrorCode } from "../../../core/documents/DocumentError";
import {
  DocumentSourceType,
  DocumentType,
} from "../../../core/documents/DocumentTypes";
import { InMemoryDocumentStore } from "../../../core/documents/storage/InMemoryDocumentStore";
import { DOCXParser } from "../../../core/documents/parsers/DOCXParser";
import { PDFParser } from "../../../core/documents/parsers/PDFParser";
import { TextParser } from "../../../core/documents/parsers/TextParser";
import { DocumentSecurityValidator } from "../../../core/documents/validation/DocumentSecurityValidator";
import { DocumentValidator } from "../../../core/documents/validation/DocumentValidator";
import { FileValidator } from "../../../core/documents/validation/FileValidator";

function makeService(overrides: { withPdfAndDocx?: boolean } = {}) {
  const pdfProvider = {
    extract: vi.fn(async (bytes: Uint8Array) => {
      const header = Buffer.from(bytes).toString("utf8");
      if (!header.startsWith("%PDF-")) throw new Error("Invalid PDF header.");
      return { text: "PDF extracted candidate content.", pageCount: 2 };
    }),
  };
  const docxProvider = {
    extract: vi.fn(async (bytes: Uint8Array) => {
      if (Buffer.from(bytes).toString("utf8") !== "PK-docx-valid") {
        throw new Error("Invalid DOCX archive.");
      }
      return { text: "DOCX extracted candidate content.", title: "CV" };
    }),
  };
  const textParser = new TextParser();
  const parsers = overrides.withPdfAndDocx === false
    ? [textParser]
    : [textParser, new PDFParser(pdfProvider), new DOCXParser(docxProvider)];
  const store = new InMemoryDocumentStore();
  const service = new DocumentService({
    parserRegistry: new DefaultDocumentParserRegistry(parsers),
    documentStore: store,
    resolveProfileId: () => "profile-1",
  });
  return { service, store, pdfProvider, docxProvider };
}

const utf8 = (text: string) => new TextEncoder().encode(text);

async function expectCode(promise: Promise<unknown>, code: DocumentErrorCode, message?: RegExp) {
  try {
    await promise;
    throw new Error(`Expected DocumentError ${code}`);
  } catch (error) {
    expect(error).toBeInstanceOf(DocumentError);
    expect((error as DocumentError).code, (error as DocumentError).message).toBe(code);
    if (message) expect((error as DocumentError).message).toMatch(message);
  }
}

describe("document validation", () => {
  it("validates source payload contracts before parsing", () => {
    const fileValidator = new FileValidator();
    expect(() => fileValidator.validate(undefined as never)).toThrow(DocumentError);
    expect(() => fileValidator.validate({ type: DocumentSourceType.FILE })).toThrow(/either a path or raw data/i);
    expect(() => fileValidator.validate({ type: DocumentSourceType.MEMORY })).toThrow(/raw data/i);
    expect(() => fileValidator.validate({ type: DocumentSourceType.URL })).toThrow(/URL/i);
    expect(() =>
      fileValidator.validate({ type: DocumentSourceType.MEMORY, data: "not-bytes" as never }),
    ).toThrow(/Uint8Array/i);
    expect(() =>
      fileValidator.validate(
        { type: DocumentSourceType.MEMORY, data: new Uint8Array(11) },
        { maxFileSizeBytes: 10 },
      ),
    ).toThrow(DocumentError);
    expect(
      fileValidator.validate(
        { type: DocumentSourceType.MEMORY, data: new Uint8Array(10) },
        { maxFileSizeBytes: 10 },
      ),
    ).toMatchObject({ valid: true, sizeBytes: 10 });
  });

  it("rejects traversal, absolute, control-character filenames and unsafe URLs", () => {
    const security = new DocumentSecurityValidator();
    for (const filename of [
      "",
      "   ",
      "../secret.txt",
      "..\\secret.txt",
      "dir/../secret.txt",
      "/etc/passwd.txt",
      "C:\\evil.txt",
      "\\\\server\\share\\file.txt",
      "bad\u0000name.txt",
      "bad\nname.txt",
    ]) {
      expect(() => security.validate({ type: DocumentSourceType.FILE, filename }), filename).toThrow(
        DocumentError,
      );
    }
    for (const url of ["file:///etc/passwd", "ftp://example.test/cv.pdf", "javascript:alert(1)", "not a url"]) {
      expect(() => security.validate({ type: DocumentSourceType.URL, url }), url).toThrow(DocumentError);
    }
    expect(security.validate({ type: DocumentSourceType.URL, url: "https://example.test/cv.pdf" })).toEqual({
      safe: true,
      warnings: [],
    });
    expect(security.validate({ type: DocumentSourceType.FILE, filename: "cv.pdf" })).toEqual({
      safe: true,
      warnings: [],
    });
  });

  it("reports zero-byte input as a security warning without claiming corruption", () => {
    const result = new DocumentValidator().validate({
      type: DocumentSourceType.MEMORY,
      filename: "empty.txt",
      data: new Uint8Array(0),
    });
    expect(result.valid).toBe(true);
    expect(result.warnings.join(" ")).toMatch(/zero bytes/i);
  });
});

describe("document ingestion pipeline fault handling", () => {
  it("ingests valid text, PDF and DOCX documents and persists them to the active profile", async () => {
    const { service, store } = makeService();

    const text = await service.process({
      documentId: "doc-text",
      candidateId: "candidate-1",
      source: {
        type: DocumentSourceType.FILE,
        filename: "notes.txt",
        mimeType: "text/plain",
        data: utf8("First paragraph about TypeScript.\n\nSecond paragraph about testing."),
      },
    });
    expect(text.document.type).toBe(DocumentType.TXT);
    expect(text.document.profileId).toBe("profile-1");
    expect(text.document.candidateId).toBe("candidate-1");
    expect(text.document.chunks.length).toBeGreaterThan(0);
    expect(await store.getById(text.document.identity.id)).not.toBeNull();

    const pdf = await service.process({
      documentId: "doc-pdf",
      source: {
        type: DocumentSourceType.FILE,
        filename: "cv.pdf",
        mimeType: "application/pdf",
        data: utf8("%PDF-1.7 candidate resume"),
      },
    });
    expect(pdf.document.type).toBe(DocumentType.PDF);
    expect(pdf.document.text).toContain("PDF extracted");
    expect(pdf.document.metadata.pageCount).toBe(2);

    const docx = await service.process({
      documentId: "doc-docx",
      source: {
        type: DocumentSourceType.FILE,
        filename: "cv.docx",
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        data: utf8("PK-docx-valid"),
      },
    });
    expect(docx.document.type).toBe(DocumentType.DOCX);
    expect(docx.document.text).toContain("DOCX extracted");

    expect((await store.list()).length).toBe(3);
  });

  it("reports corrupt PDF and DOCX files as parse failures without storing them", async () => {
    const { service, store, pdfProvider, docxProvider } = makeService();

    await expectCode(
      service.process({
        documentId: "bad-pdf",
        source: {
          type: DocumentSourceType.FILE,
          filename: "broken.pdf",
          mimeType: "application/pdf",
          data: utf8("this is not a pdf"),
        },
      }),
      DocumentErrorCode.PARSE_FAILED,
      /Invalid PDF header/,
    );

    await expectCode(
      service.process({
        documentId: "bad-docx",
        source: {
          type: DocumentSourceType.FILE,
          filename: "broken.docx",
          mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          data: utf8("not a zip archive"),
        },
      }),
      DocumentErrorCode.PARSE_FAILED,
      /Invalid DOCX archive/,
    );

    expect(pdfProvider.extract).toHaveBeenCalledTimes(1);
    expect(docxProvider.extract).toHaveBeenCalledTimes(1);
    expect(await store.list()).toEqual([]);
  });

  it("rejects unsupported formats and missing parsers before storing", async () => {
    const { service, store } = makeService();
    await expectCode(
      service.process({
        documentId: "exe",
        source: {
          type: DocumentSourceType.FILE,
          filename: "malware.exe",
          mimeType: "application/octet-stream",
          data: utf8("MZ"),
        },
      }),
      DocumentErrorCode.UNSUPPORTED_FORMAT,
    );

    const textOnly = makeService({ withPdfAndDocx: false });
    await expectCode(
      textOnly.service.process({
        documentId: "pdf-no-parser",
        source: {
          type: DocumentSourceType.FILE,
          filename: "cv.pdf",
          mimeType: "application/pdf",
          data: utf8("%PDF-1.4"),
        },
      }),
      DocumentErrorCode.UNSUPPORTED_FORMAT,
      /No parser is registered/,
    );
    expect(await store.list()).toEqual([]);
    expect(await textOnly.store.list()).toEqual([]);
  });

  it("enforces size limits, rejects empty data and validates malformed sources", async () => {
    const { service, store, pdfProvider } = makeService();
    await expectCode(
      service.process({
        documentId: "oversized",
        source: {
          type: DocumentSourceType.FILE,
          filename: "cv.pdf",
          mimeType: "application/pdf",
          data: utf8("%PDF-oversized-content"),
        },
        options: { maxFileSizeBytes: 4 },
      }),
      DocumentErrorCode.FILE_TOO_LARGE,
    );
    expect(pdfProvider.extract).not.toHaveBeenCalled();

    await expectCode(
      service.process({
        documentId: "empty",
        source: {
          type: DocumentSourceType.MEMORY,
          filename: "empty.txt",
          mimeType: "text/plain",
          data: new Uint8Array(0),
        },
      }),
      DocumentErrorCode.PARSE_FAILED,
    );

    await expectCode(
      service.process({
        documentId: "no-data",
        source: { type: DocumentSourceType.MEMORY, filename: "notes.txt" },
      }),
      DocumentErrorCode.INVALID_INPUT,
    );

    expect(await store.list()).toEqual([]);
  });

  it("rejects traversal filenames and unsafe URL sources before parsing", async () => {
    const { service, store } = makeService();
    for (const filename of ["../secret.txt", "..\\secret.txt", "/absolute.txt", "bad\u0000.txt"]) {
      await expectCode(
        service.process({
          documentId: `bad-${filename}`,
          source: {
            type: DocumentSourceType.FILE,
            filename,
            mimeType: "text/plain",
            data: utf8("secret"),
          },
        }),
        DocumentErrorCode.SECURITY_VALIDATION_FAILED,
      );
    }

    await expectCode(
      service.process({
        documentId: "file-url",
        source: {
          type: DocumentSourceType.URL,
          filename: "notes.txt",
          url: "file:///etc/passwd",
        },
      }),
      DocumentErrorCode.SECURITY_VALIDATION_FAILED,
    );
    expect(await store.list()).toEqual([]);
  });

  it("does not overwrite an existing document when the external ID collides", async () => {
    const { service, store } = makeService();
    const first = await service.process({
      documentId: "fixed-id",
      source: {
        type: DocumentSourceType.FILE,
        filename: "first.txt",
        mimeType: "text/plain",
        externalId: "fixed-id",
        data: utf8("Original candidate content."),
      },
    });
    expect(first.document.identity.id).toBe("fixed-id");

    await expectCode(
      service.process({
        documentId: "fixed-id",
        source: {
          type: DocumentSourceType.FILE,
          filename: "second.txt",
          mimeType: "text/plain",
          externalId: "fixed-id",
          data: utf8("Replacement content should not overwrite."),
        },
      }),
      DocumentErrorCode.STORAGE_FAILED,
    );

    const stored = await store.getById("fixed-id");
    expect(stored?.text).toBe("Original candidate content.");
    expect((await store.list()).length).toBe(1);
  });

  it("honors cancellation and does not persist partial results", async () => {
    const { service, store, pdfProvider } = makeService();
    const controller = new AbortController();
    controller.abort();

    await expectCode(
      service.process({
        documentId: "cancelled",
        source: {
          type: DocumentSourceType.FILE,
          filename: "cv.pdf",
          mimeType: "application/pdf",
          data: utf8("%PDF-1.7"),
        },
        options: { signal: controller.signal },
      }),
      DocumentErrorCode.ABORTED,
    );
    expect(pdfProvider.extract).not.toHaveBeenCalled();
    expect(await store.list()).toEqual([]);
  });
});
