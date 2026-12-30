import { describe, expect, it } from "vitest";
import { parsePayslipLines } from "@/import/parser";
import { textLine, type TextLine, type Token } from "@/import/pdfText";

/** A line from words placed at character columns, like OCR token positions. */
function at(words: [string, number][]): TextLine {
  const tokens: Token[] = words.map(([s, col]) => ({
    s,
    x: col * 5,
    w: s.length * 5,
    c: 90,
  }));
  tokens.sort((a, b) => a.x - b.x);
  return { text: tokens.map((t) => t.s).join(" "), tokens, ocr: true };
}

const head = [
  textLine("Entgeltabrechnung Oktober 2026"),
  textLine("Lohnart Bezeichnung Stunden Satz Betrag"),
];

// Recorded case: the header "KVverspfl. Netto Auszahlung Gesamtbrutto Steuerbrutto" was split,
// with "KVverspfl. Netto Auszahlung" on the first line and "Gesamtbrutto Steuerbrutto" on the second.
const first: [string, number][] = [
  ["KVverspfl.", 40],
  ["Netto", 52],
  ["Auszahlung", 62],
];
const second: [string, number][] = [
  ["Gesamtbrutto", 2],
  ["Steuerbrutto", 20],
];
const values: [string, number][] = [
  ["3.501,48", 2],
  ["3.401,48", 20],
  ["3.401,48", 40],
  ["2.310,15", 52],
  ["2.300,15", 62],
];

const parse = (rows: TextLine[]) => parsePayslipLines([...head, ...rows]);

describe("SL-36 summary labels split across lines", () => {
  it("recovers net pay from the recorded split header by horizontal position", () => {
    const p = parse([at(first), at(second), at(values)]);
    expect(p.summary.netto?.value).toBe(2310.15);
    expect(p.summary.netto?.confidence).toBe("pruefen");
    expect(p.summary.netto?.source).toContain("KVverspfl.");
    expect(p.summary.netto?.source).toContain("Gesamtbrutto");
    expect(p.summary.gesamtbrutto?.value).toBe(3501.48);
    expect(p.summary.auszahlung?.value).toBe(2300.15);
  });

  it("works when the two label lines come in reversed order", () => {
    const p = parse([at(second), at(first), at(values)]);
    expect(p.summary.netto?.value).toBe(2310.15);
    expect(p.summary.gesamtbrutto?.value).toBe(3501.48);
  });

  it("keeps a normal single-line summary header as before", () => {
    const p = parse([at([...second, ...first]), at(values)]);
    expect(p.summary.netto?.value).toBe(2310.15);
    expect(p.summary.netto?.source).not.toContain("split across");
    expect(p.summary.gesamtbrutto?.value).toBe(3501.48);
  });

  it("does not merge rows with duplicate fields", () => {
    const p = parse([
      at([["Netto", 52]]),
      at([
        ["Netto", 21],
        ["Gesamtbrutto", 2],
      ]),
      at(values),
    ]);
    expect(p.summary.netto).toBeUndefined();
    expect(
      p.ignored.some((i) => i.reason.includes("could not be combined")),
    ).toBe(true);
  });

  it("does not merge rows whose labels overlap", () => {
    const p = parse([at([["Netto", 20]]), at(second), at(values)]);
    expect(p.summary.netto).toBeUndefined();
  });

  it("never takes the net value from a yearly cumulative block", () => {
    const p = parse([
      at(first),
      textLine("Jahressummen"),
      at(second),
      at(values),
    ]);
    expect(p.summary.netto?.source ?? "").not.toContain("split across");
  });
});
