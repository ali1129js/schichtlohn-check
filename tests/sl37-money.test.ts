import { describe, expect, it } from "vitest";
import { parsePayslipLines } from "@/import/parser";
import { textLine, type TextLine } from "@/import/pdfText";
import { applyPreview, buildPreview } from "@/import/preview";
import { emptyPayslip } from "@/lib/model";

/** Place a synthetic row under the columns of a payslip table, as OCR would read it. */
function table(row: string): TextLine[] {
  const parts = row.split(" ");
  const code = parts.shift()!;
  const firstNumber = parts.findIndex((p) => /^[+-]?\d/.test(p));
  const label = parts.slice(0, firstNumber);
  const values = parts.slice(firstNumber);
  const amount = values.pop()!;
  const header = textLine("LA   Lohnartbezeichnung");
  const put = (line: TextLine, s: string, x: number) => {
    line.tokens.push({ s, x, w: s.length * 5 });
  };
  header.tokens = [];
  put(header, "LA", 40);
  put(header, "Lohnartbezeichnung", 70);
  put(header, "Tage", 280);
  put(header, "Menge", 325);
  put(header, "Satz", 380);
  put(header, "Zu/Ab", 425);
  put(header, "St", 462);
  put(header, "SV", 478);
  put(header, "Betrag", 520);
  const line: TextLine = { text: row, tokens: [], ocr: true };
  put(line, code, 40);
  label.forEach((word, i) => put(line, word, 70 + i * 100));
  if (values[0] !== undefined) put(line, values[0], 350 - values[0].length * 5);
  if (values[1] !== undefined) put(line, values[1], 400 - values[1].length * 5);
  put(line, amount, 550 - amount.length * 5);
  header.text = header.tokens.map((t) => t.s).join(" ");
  return [header, line];
}

const layouts: [string, (row: string) => TextLine[] | string[]][] = [
  ["column table", (row) => table(row)],
  ["plain line", (row) => [row]],
];

describe.each(layouts)(
  "SL-37 misread money amounts (%s, synthetic rows)",
  (_name, make) => {
    it("marks 152,00 x 2,18 with the amount 331,366 as pruefen and keeps the original text", () => {
      const p = parsePayslipLines(
        make("1100 Branchenzuschlag 152,00 2,18 331,366"),
      );
      expect(p.rows[0]).toMatchObject({
        amount: 331.366,
        confidence: "pruefen",
        amountText: "331,366",
      });
      expect(p.rows[0]?.note).toContain('"331,366"');
      const amount = buildPreview(p).find((f) => f.id.endsWith(".amount"));
      expect(amount?.text).toBe("331,366");
      expect(amount?.confidence).toBe("pruefen");
    });

    it("keeps 152,00 x 2,18 with the amount 331,36 sicher", () => {
      const p = parsePayslipLines(
        make("1100 Branchenzuschlag 152,00 2,18 331,36"),
      );
      expect(p.rows[0]).toMatchObject({ amount: 331.36, confidence: "sicher" });
      expect(p.rows[0]?.amountText).toBeUndefined();
    });

    it("marks a large amount that is off by 0,50 EUR as pruefen", () => {
      const p = parsePayslipLines(
        make("1000 Normalstunden 150,00 16,08 2.412,50"),
      );
      expect(p.rows[0]).toMatchObject({
        amount: 2412.5,
        confidence: "pruefen",
      });
      expect(p.rows[0]?.note).toContain("does not match the amount");
    });

    it("accepts normal one-cent rounding", () => {
      const p = parsePayslipLines(make("1000 Normalstunden 6,50 4,17 27,11"));
      expect(p.rows[0]).toMatchObject({ amount: 27.11, confidence: "sicher" });
    });

    it("keeps a negative deduction sicher when its size matches", () => {
      const p = parsePayslipLines(
        make("1000 Normalstunden -10,00 15,00 -150,00"),
      );
      expect(p.rows[0]).toMatchObject({ amount: -150, confidence: "sicher" });
    });

    it("does not reject hours that have more than two decimals", () => {
      const p = parsePayslipLines(make("1000 Normalstunden 6,505 4,17 27,13"));
      expect(p.rows[0]?.confidence).toBe("sicher");
      expect(p.rows[0]?.note ?? "").not.toContain("decimal digits");
    });

    it("lets the preview correct a misread amount before applying", () => {
      const p = parsePayslipLines(
        make("1100 Branchenzuschlag 152,00 2,18 331,366"),
      );
      const fields = buildPreview(p).map((f) =>
        f.id.endsWith(".amount") ? { ...f, text: "331,36" } : f,
      );
      const result = applyPreview(fields, emptyPayslip());
      expect(result.ok).toBe(true);
      if (result.ok)
        expect(
          Object.values(result.payslip.lines).some((l) => l?.amount === 331.36),
        ).toBe(true);
    });

    it("does not recover a misread base label when the amount has extra decimals (SL-31)", () => {
      const p = parsePayslipLines(
        make("1000 Normaistunden 150,00 16,08 2.412,006"),
      );
      expect(p.rows[0]?.category).toBe("other");
      expect(p.lines.grundlohn).toBeUndefined();
    });

    it("still recovers a misread base label when the numbers add up (SL-31)", () => {
      const p = parsePayslipLines(
        make("1000 Normaistunden 150,00 16,08 2.412,00"),
      );
      expect(p.rows[0]).toMatchObject({
        category: "base",
        confidence: "pruefen",
      });
    });
  },
);

describe("SL-37 malformed summary totals", () => {
  it("marks a summary total with more than two decimal digits as pruefen", () => {
    const p = parsePayslipLines(["Gesamtbrutto 3.030,155", "Netto 2.100,00"]);
    expect(p.summary.gesamtbrutto).toMatchObject({
      value: 3030.155,
      confidence: "pruefen",
    });
    expect(p.summary.gesamtbrutto?.note).toContain('"3.030,155"');
    expect(p.summary.netto?.confidence).toBe("sicher");
  });
});
