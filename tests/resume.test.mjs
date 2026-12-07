import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { zipSync } from "fflate";
import { chromium } from "playwright";
import { createProfile } from "../extension/profile/schema.mjs";
import { MAX_RESUME_BYTES, parseResume } from "../extension/resume/index.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const pdfVendor = join(root, "node_modules", "pdfjs-dist");

const completeText = [
  "Full name: Alex Morgan",
  "First name: Alex",
  "Middle name: Taylor",
  "Last name: Morgan",
  "alex@example.test",
  "Phone: +1 (212) 555-0188",
  "Country code: +1",
  "Address: 10 Example Street",
  "City: Denver",
  "State: Colorado",
  "Postal code: 80202",
  "Country: United States",
  "LinkedIn: https://www.linkedin.com/in/example",
  "GitHub: https://github.com/example",
  "Portfolio: https://example.test",
  "Current employer: Example Studio",
  "Current job title: Senior Backend Engineer",
  "Total work experience: 5.5 years",
  "Professional Summary",
  "Backend engineer building APIs.",
  "Work Experience",
  "Company: Example Studio",
  "Job title: Senior Backend Engineer",
  "Employment dates: Jan 2020 – Present",
  "- Built an internal billing API.",
  "Education",
  "Bachelor of Science | Demo University | 2019",
  "Specialization: Computer Science",
  "GPA: 3.5 / 4",
  "Technical Skills",
  "Languages: Java, TypeScript, java",
  "Databases: PostgreSQL",
  "Certifications",
  "AWS Developer | AWS | 2024",
  "Projects",
  "Example Search | https://example.test/search | Inverted index",
  "Publications",
  "A case study | 2024",
  "Achievements",
  "- Example innovation award",
].join("\n");

test("parses labeled TXT contact details, qualifications and history into a valid editable draft", async () => {
  const result = await parseResume(new File([completeText], "Backend.TXT"));
  const { draft, provenance, review } = result;
  const valid = createProfile({ name: "Imported", ...draft });
  assert.deepEqual([valid.personal.firstName, valid.personal.middleName, valid.personal.lastName], [
    "Alex", "Taylor", "Morgan",
  ]);
  assert.equal(valid.personal.email, "alex@example.test");
  assert.equal(valid.personal.countryCode, "+1");
  assert.equal(valid.personal.city, "Denver");
  assert.equal(valid.personal.postalCode, "80202");
  assert.equal(valid.links.linkedin, "https://www.linkedin.com/in/example");
  assert.equal(valid.links.github, "https://github.com/example");
  assert.equal(valid.links.portfolio, "https://example.test/");
  assert.equal(valid.professional.summary, "Backend engineer building APIs.");
  assert.equal(valid.professional.totalExperienceYears, 5.5);
  assert.deepEqual(valid.employment[0].startDate, { year: 2020, month: 1 });
  assert.ok(valid.employment[0].ongoing);
  assert.equal(valid.employment[0].responsibilities, "Built an internal billing API.");
  assert.equal(valid.education[0].institution, "Demo University");
  assert.deepEqual(valid.education[0].graduationDate, { year: 2019 });
  assert.deepEqual(valid.education[0].grade, { value: 3.5, scale: 4 });
  assert.deepEqual(valid.skills.map(({ label }) => label), ["Java", "TypeScript", "PostgreSQL"]);
  assert.equal(valid.certifications[0].issuer, "AWS");
  assert.equal(valid.projects[0].url, "https://example.test/search");
  assert.equal(valid.publications[0].title, "A case study");
  assert.equal(valid.achievements[0].title, "Example innovation award");
  assert.equal(draft.preferences, undefined);
  assert.deepEqual(provenance["personal.email"], {
    source: "TXT", evidence: "alex@example.test", confidence: "high",
  });
  assert.equal(provenance["education.0.degree"].confidence, "review");
  assert.match(review[0], /review/i);
});

test("keeps missing components and ambiguous contacts unset and does not infer experience or preferences", async () => {
  const { draft, review, provenance } = await parseResume(new File([[
    "Alex Morgan",
    "alex@example.test or hiring@example.test",
    "Professional Experience",
    "Software Engineer | Example Ltd | Jan 2020 – Dec 2024",
    "References",
    "Email: person@example.test",
  ].join("\n")], "resume.txt"));
  assert.equal(draft.personal?.fullName, "Alex Morgan");
  assert.equal(draft.personal?.firstName, undefined);
  assert.equal(draft.personal?.email, undefined);
  assert.equal(draft.professional?.totalExperienceYears, undefined);
  assert.equal(draft.preferences, undefined);
  assert.equal(provenance["personal.fullName"].confidence, "review");
  assert.ok(review.some((line) => /multiple email/i.test(line)));
});

test("bounds input and rejects unsupported formats, mislabeled files and binary text", async () => {
  await assert.rejects(parseResume(new File(["x"], "resume.doc")), /choose a pdf, docx or txt/i);
  await assert.rejects(parseResume(new File(["text"], "resume.pdf")), /PDF header/);
  await assert.rejects(parseResume(new File(["text"], "resume.docx")), /DOCX ZIP header/);
  await assert.rejects(parseResume(new File([new Uint8Array([0, 10])], "resume.txt")), /binary data/);
  await assert.rejects(parseResume(new File([], "resume.txt")), /empty/);
  await assert.rejects(parseResume({
    name: "resume.txt", size: MAX_RESUME_BYTES + 1,
    arrayBuffer: async () => assert.fail("An oversized file should not be loaded."),
  }), /file limit/);
});

function pdfFixture(lines = []) {
  const operations = lines.length
    ? "BT /F1 12 Tf 50 750 Td\n" + lines.map((line, index) =>
      (index > 0 ? "0 -16 Td " : "") + "(" + line.replace(/[\\()]/g, "\\$&") + ") Tj").join("\n") + "\nET"
    : "";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length " + Buffer.byteLength(operations) + " >>\nstream\n" + operations + "\nendstream",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += (index + 1) + " 0 obj\n" + object + "\nendobj\n";
  }
  const xref = Buffer.byteLength(pdf);
  pdf += "xref\n0 " + offsets.length + "\n0000000000 65535 f \n" +
    offsets.slice(1).map((offset) => String(offset).padStart(10, "0") + " 00000 n \n").join("") +
    "trailer\n<< /Size " + offsets.length + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF";
  return Buffer.from(pdf);
}

function docxFixture() {
  const w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const r = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const paragraph = (value) => "<w:p><w:r><w:t>" + value + "</w:t></w:r></w:p>";
  const xml = '<w:document xmlns:w="' + w + '" xmlns:r="' + r + '"><w:body>' +
    paragraph("Alex Morgan") + paragraph("alex@example.test") +
    '<w:p><w:hyperlink r:id="rId1"><w:r><w:t>LinkedIn</w:t></w:r></w:hyperlink></w:p>' +
    paragraph("Technical Skills") + paragraph("Java, PostgreSQL") + "</w:body></w:document>";
  const rels = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="' + r + '/hyperlink" TargetMode="External" Target="https://www.linkedin.com/in/example"/>' +
    "</Relationships>";
  return zipSync({
    "[Content_Types].xml": new TextEncoder().encode('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    "_rels/.rels": new TextEncoder().encode('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="' + r + '/officeDocument" Target="word/document.xml"/></Relationships>'),
    "word/document.xml": new TextEncoder().encode(xml),
    "word/_rels/document.xml.rels": new TextEncoder().encode(rels),
  });
}

test("extracts real PDF and DOCX content in Chromium using only local package assets", async (t) => {
  const bundled = await build({
    entryPoints: [join(root, "extension/resume/index.mjs")],
    bundle: true, format: "esm", platform: "browser", write: false,
  });
  const browser = await chromium.launch({
    ...(process.env.CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH } : {}),
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const requests = [];
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    requests.push(url.href);
    if (url.hostname !== "resume-parser.test") return route.abort();
    switch (url.pathname) {
      case "/":
        return route.fulfill({ contentType: "text/html", body: "<title>Resume parser fixture</title>" });
      case "/resume.mjs":
        return route.fulfill({ contentType: "text/javascript", body: bundled.outputFiles[0].text });
      case "/vendor/pdf.worker.mjs":
        return route.fulfill({
          contentType: "text/javascript", body: await readFile(join(pdfVendor, "legacy/build/pdf.worker.mjs")),
        });
    }
    const font = /^\/vendor\/standard_fonts\/([\w.-]+)$/.exec(url.pathname);
    if (font) return route.fulfill({ body: await readFile(join(pdfVendor, "standard_fonts", font[1])) });
    return route.fulfill({ status: 404, body: "asset missing" });
  });
  await page.goto("https://resume-parser.test/");
  const parseInBrowser = (bytes, name) => page.evaluate(async ({ bytes: content, name: filename }) => {
    const { parseResume: parse } = await import("/resume.mjs");
    return parse(new File([new Uint8Array(content)], filename), {
      workerUrl: new URL("/vendor/pdf.worker.mjs", location.href).href,
    });
  }, { bytes: [...bytes], name });

  const pdf = await parseInBrowser(pdfFixture(["Alex Morgan", "alex@example.test", "Skills", "Java, PostgreSQL"]), "resume.pdf");
  assert.equal(pdf.draft.personal.email, "alex@example.test");
  assert.deepEqual(pdf.draft.skills.map(({ label }) => label), ["Java", "PostgreSQL"]);
  assert.equal(pdf.provenance["personal.email"].source, "PDF");

  const emptyPdf = await parseInBrowser(pdfFixture(), "scan.pdf");
  assert.deepEqual(emptyPdf.draft, {});
  assert.ok(emptyPdf.review.some((line) => /selectable text/.test(line)));

  const docx = await parseInBrowser(docxFixture(), "resume.docx");
  assert.equal(docx.draft.personal.email, "alex@example.test");
  assert.equal(docx.draft.links.linkedin, "https://www.linkedin.com/in/example");
  assert.deepEqual(docx.draft.skills.map(({ label }) => label), ["Java", "PostgreSQL"]);
  assert.equal(docx.provenance["personal.email"].source, "DOCX");

  const maliciousXml = zipSync({
    "word/document.xml": new TextEncoder().encode('<!DOCTYPE document [<!ENTITY bad SYSTEM "https://outside.test/file">]><document>&bad;</document>'),
  });
  await assert.rejects(parseInBrowser(maliciousXml, "entity.docx"), /declarations/);
  const oversizedXml = zipSync({ "word/document.xml": new Uint8Array(2 * 1024 * 1024 + 1) });
  await assert.rejects(parseInBrowser(oversizedXml, "large.docx"), /extraction limit/);
  assert.ok(requests.some((url) => url.endsWith("/vendor/pdf.worker.mjs")));
  assert.ok(requests.every((url) => new URL(url).hostname === "resume-parser.test"));
});
