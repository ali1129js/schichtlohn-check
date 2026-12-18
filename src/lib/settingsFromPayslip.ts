import type { Confidence, ParsedPayslip } from "@/import/parser";
import { num2 } from "./format";
import type { Settings } from "./model";
import { ENTGELTGRUPPEN, type Entgeltgruppe } from "@/rules/defaults";

export interface DetectedSettingChange {
  key: "eg" | "baseRate" | "bz" | "nightPct" | "sundayPct" | "holidayPct" | "overtimePct" | "surchargeBase";
  label: string;
  valueText: string;
  source: string;
  confidence: Confidence;
  note?: string;
}

export interface InferredSettings {
  patch: Partial<Settings>;
  changes: DetectedSettingChange[];
  notes: string[];
  manualCheck: string[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function matchEntgeltgruppe(raw: string): Entgeltgruppe | null {
  const m = /(?:^|\b(?:eg|entgeltgruppe)\s*)(2[ab]|[1-9])\b/i.exec(raw.trim());
  if (!m) return null;
  const candidate = m[1]!.toLowerCase();
  return (ENTGELTGRUPPEN as readonly string[]).includes(candidate) ? (candidate as Entgeltgruppe) : null;
}

/**
 * Pure helper that infers a proposed Settings patch from a parsed payslip.
 * Never mutates input and never guesses fields absent from payslips
 * (workplace Bundesland, weekly hours, night window).
 */
export function inferSettingsFromPayslip(parsed: ParsedPayslip, current: Settings): InferredSettings {
  const patch: Partial<Settings> = {};
  const changes: DetectedSettingChange[] = [];
  const notes: string[] = [];

  // 1. Base hourly rate
  const grundlohn = parsed.lines.grundlohn;
  const stundenlohn = parsed.summary.stundenlohn;
  let detectedBase: number | undefined;
  if (grundlohn?.rate !== undefined && grundlohn.rate > 0 && grundlohn.rate <= 1000) {
    detectedBase = round2(grundlohn.rate);
    patch.baseRate = detectedBase;
    changes.push({
      key: "baseRate",
      label: "Base hourly rate",
      valueText: `${num2(detectedBase)} €/h`,
      source: grundlohn.source || "Grundlohn line",
      confidence: grundlohn.confidence,
    });
  } else if (stundenlohn && stundenlohn.value > 0 && stundenlohn.value <= 1000) {
    detectedBase = round2(stundenlohn.value);
    patch.baseRate = detectedBase;
    changes.push({
      key: "baseRate",
      label: "Base hourly rate",
      valueText: `${num2(detectedBase)} €/h`,
      source: stundenlohn.source || "Stundenlohn summary",
      confidence: stundenlohn.confidence,
    });
  }

  // 2. Entgeltgruppe from header info
  const egInfo = parsed.info.find((i) => /entgeltgruppe|^eg$/i.test(i.label.trim()));
  const matchedEg = egInfo ? matchEntgeltgruppe(egInfo.value) : null;
  if (matchedEg) {
    patch.eg = matchedEg;
    changes.push({
      key: "eg",
      label: "Entgeltgruppe",
      valueText: `EG ${matchedEg}`,
      source: `${egInfo!.label}: ${egInfo!.value}`,
      confidence: "sicher",
    });
  } else if (detectedBase !== undefined) {
    patch.eg = "custom";
    changes.push({
      key: "eg",
      label: "Entgeltgruppe",
      valueText: "Custom rate",
      source: egInfo ? `${egInfo.label}: ${egInfo.value}` : "No ETV Entgeltgruppe on payslip",
      confidence: "pruefen",
    });
  }

  const refBase = detectedBase ?? (current.baseRate > 0 ? current.baseRate : 0);

  // 3. Branchenzuschlag
  const bzLine = parsed.lines.branchenzuschlag;
  const bzRate = bzLine?.rate !== undefined && bzLine.rate > 0 && bzLine.rate <= 100 ? round2(bzLine.rate) : undefined;
  if (bzRate !== undefined && bzLine) {
    patch.bzAuto = false;
    patch.bzMode = "eur";
    patch.bzEur = bzRate;
    let note: string | undefined;
    if (refBase > 0) {
      const approxPct = (bzRate / refBase) * 100;
      const rounded = Math.round(approxPct);
      note =
        Math.abs(approxPct - rounded) < 0.15
          ? `≈ ${rounded} % of base rate`
          : `≈ ${approxPct.toFixed(1).replace(".", ",")} % of base rate`;
    }
    changes.push({
      key: "bz",
      label: "Branchenzuschlag",
      valueText: `${num2(bzRate)} €/h`,
      source: bzLine.source || "Branchenzuschlag line",
      confidence: bzLine.confidence,
      note,
    });
  } else if (detectedBase !== undefined) {
    notes.push("No Branchenzuschlag row found on this payslip (kept your current setting; set it to 0 if not applicable).");
  }

  // 4. Surcharge base (base vs base+bz)
  if (detectedBase !== undefined && bzRate !== undefined) {
    const surchargeRows = [parsed.lines.nacht, parsed.lines.sonntag, parsed.lines.feiertag].filter(
      (r): r is NonNullable<typeof r> => Boolean(r && r.baseRate !== undefined && r.baseRate > 0),
    );
    const probe = surchargeRows[0];
    if (probe && probe.baseRate !== undefined) {
      const distBase = Math.abs(probe.baseRate - detectedBase);
      const distCombined = Math.abs(probe.baseRate - (detectedBase + bzRate));
      const minDist = Math.min(distBase, distCombined);
      if (minDist <= 0.15) {
        const inferredBase: Settings["surchargeBase"] = distCombined < distBase ? "base+bz" : "base";
        patch.surchargeBase = inferredBase;
        changes.push({
          key: "surchargeBase",
          label: "Surcharges calculated on",
          valueText: inferredBase === "base+bz" ? "base + Branchenzuschlag" : "base rate only",
          source: probe.source || `Satz ${num2(probe.baseRate)} €`,
          confidence: probe.confidence,
        });
      }
    }
  }

  // 5. Surcharge percentages (night, sunday, holiday, overtime)
  const surchargeSpecs: {
    lineKey: "nacht" | "sonntag" | "feiertag" | "mehrarbeit";
    settingKey: "nightPct" | "sundayPct" | "holidayPct" | "overtimePct";
    label: string;
  }[] = [
    { lineKey: "nacht", settingKey: "nightPct", label: "Night surcharge" },
    { lineKey: "sonntag", settingKey: "sundayPct", label: "Sunday surcharge" },
    { lineKey: "feiertag", settingKey: "holidayPct", label: "Holiday surcharge" },
    { lineKey: "mehrarbeit", settingKey: "overtimePct", label: "Overtime surcharge" },
  ];

  for (const spec of surchargeSpecs) {
    const row = parsed.lines[spec.lineKey];
    if (!row || row.rate === undefined || row.rate <= 0) continue;
    const baseForPct =
      row.baseRate !== undefined && row.baseRate > 0
        ? row.baseRate
        : patch.surchargeBase === "base+bz" && detectedBase !== undefined && bzRate !== undefined
          ? detectedBase + bzRate
          : refBase;
    if (baseForPct <= 0) continue;
    const pct = Math.round((row.rate / baseForPct) * 100);
    if (pct >= 5 && pct <= 200) {
      patch[spec.settingKey] = pct;
      changes.push({
        key: spec.settingKey,
        label: spec.label,
        valueText: `${pct} % (${num2(row.rate)} €/h)`,
        source: row.source || spec.label,
        confidence: row.confidence,
      });
    }
  }

  return {
    patch,
    changes,
    notes,
    manualCheck: ["Workplace state (Bundesland)", "Weekly contractual hours", "Night work window"],
  };
}
