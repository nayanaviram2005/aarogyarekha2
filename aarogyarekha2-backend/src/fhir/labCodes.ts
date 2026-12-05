import { SYS } from './codes.js';

export interface UnitRule { match: RegExp; factor: number }

export interface LabCode {
  code: string;
  display: string;
  ucum: string;
  ucumDisplay: string;
  units: UnitRule[];
}

export interface LabMapping {
  coding: { system: string; code: string; display: string };
  value: number;
  quantity: { value: number; unit: string; system: string; code: string };
}

const MG_DL: UnitRule[] = [{ match: /^(mg\/dl|mgs\/dl|mg%)$/, factor: 1 }];
const G_DL: UnitRule[] = [{ match: /^((g|gm|gms|gram|grams)\/dl|g%)$/, factor: 1 }];
const PERCENT: UnitRule[] = [{ match: /^(%|percent|pct)$/, factor: 1 }];
const MMOL_L: UnitRule[] = [{ match: /^(mmol|meq)\/l$/, factor: 1 }];
const U_L: UnitRule[] = [{ match: /^(u|iu)\/l$/, factor: 1 }];
const PER_UL = /^(cells?)?\/(ul|mcl|mm3|cumm|cmm)$/;
const THOUSAND_PER_UL = /^(k3|thou|thousand|k)\/(ul|mcl|mm3|cumm|cmm)$/;
const LAKH_PER_UL = /^(lakhs?|lacs?)\/(ul|mcl|mm3|cumm|cmm)$/;
const MILLION_PER_UL = /^(m6|mill|mil|million|millions)\/(ul|mcl|mm3|cumm|cmm)$/;

const THOUSANDS_COUNT: UnitRule[] = [
  { match: THOUSAND_PER_UL, factor: 1 },
  { match: PER_UL, factor: 0.001 },
  { match: LAKH_PER_UL, factor: 100 },
];

const lab = (code: string, display: string, ucum: string, ucumDisplay: string, units: UnitRule[]): LabCode => ({ code, display, ucum, ucumDisplay, units });

export const LAB_LOINC: Record<string, LabCode> = {
  haemoglobin: lab('718-7', 'Hemoglobin [Mass/volume] in Blood', 'g/dL', 'g/dL', G_DL),
  hba1c: lab('4548-4', 'Hemoglobin A1c/Hemoglobin.total in Blood', '%', '%', PERCENT),
  wbc_count: lab('6690-2', 'Leukocytes [#/volume] in Blood by Automated count', '10*3/uL', '10*3/uL', THOUSANDS_COUNT),
  rbc_count: lab('789-8', 'Erythrocytes [#/volume] in Blood by Automated count', '10*6/uL', '10*6/uL', [
    { match: MILLION_PER_UL, factor: 1 },
    { match: PER_UL, factor: 0.000001 },
  ]),
  platelet_count: lab('777-3', 'Platelets [#/volume] in Blood by Automated count', '10*3/uL', '10*3/uL', THOUSANDS_COUNT),
  haematocrit: lab('4544-3', 'Hematocrit [Volume Fraction] of Blood by Automated count', '%', '%', PERCENT),
  mcv: lab('787-2', 'MCV [Entitic mean volume] in Red Blood Cells by Automated count', 'fL', 'fL', [{ match: /^(fl|cumicron|cumicrons|femtoliters?|femtolitres?)$/, factor: 1 }]),
  mch: lab('785-6', 'MCH [Entitic mass] by Automated count', 'pg', 'pg', [{ match: /^pg$/, factor: 1 }]),
  mchc: lab('786-4', 'MCHC [Entitic Mass/volume] in Red Blood Cells by Automated count', 'g/dL', 'g/dL', G_DL),
  esr: lab('4537-7', 'Erythrocyte [Sedimentation Rate] in Blood by Westergren method', 'mm/h', 'mm/h', [{ match: /^mm\/(h|hr|hrs|hour|1sthr|1sthour|firsthour)$/, factor: 1 }]),
  glucose_fasting: lab('1558-6', 'Fasting glucose [Mass/volume] in Serum or Plasma', 'mg/dL', 'mg/dL', MG_DL),
  glucose_random: lab('2345-7', 'Glucose [Mass/volume] in Serum or Plasma', 'mg/dL', 'mg/dL', MG_DL),
  creatinine: lab('2160-0', 'Creatinine [Mass/volume] in Serum or Plasma', 'mg/dL', 'mg/dL', MG_DL),
  urea: lab('3091-6', 'Urea [Mass/volume] in Serum or Plasma', 'mg/dL', 'mg/dL', MG_DL),
  bun: lab('3094-0', 'Urea nitrogen [Mass/volume] in Serum or Plasma', 'mg/dL', 'mg/dL', MG_DL),
  sodium: lab('2951-2', 'Sodium [Moles/volume] in Serum or Plasma', 'mmol/L', 'mmol/L', MMOL_L),
  potassium: lab('2823-3', 'Potassium [Moles/volume] in Serum or Plasma', 'mmol/L', 'mmol/L', MMOL_L),
  bilirubin_total: lab('1975-2', 'Bilirubin.total [Mass/volume] in Serum or Plasma', 'mg/dL', 'mg/dL', MG_DL),
  bilirubin_direct: lab('1968-7', 'Bilirubin.direct [Mass/volume] in Serum or Plasma', 'mg/dL', 'mg/dL', MG_DL),
  ast_sgot: lab('1920-8', 'Aspartate aminotransferase [Enzymatic activity/volume] in Serum or Plasma', 'U/L', 'U/L', U_L),
  alt_sgpt: lab('1742-6', 'Alanine aminotransferase [Enzymatic activity/volume] in Serum or Plasma', 'U/L', 'U/L', U_L),
  alp: lab('6768-6', 'Alkaline phosphatase [Enzymatic activity/volume] in Serum or Plasma', 'U/L', 'U/L', U_L),
  total_protein: lab('2885-2', 'Protein [Mass/volume] in Serum or Plasma', 'g/dL', 'g/dL', G_DL),
  albumin: lab('1751-7', 'Albumin [Mass/volume] in Serum or Plasma', 'g/dL', 'g/dL', G_DL),
  hdl: lab('2085-9', 'Cholesterol in HDL [Mass/volume] in Serum or Plasma', 'mg/dL', 'mg/dL', MG_DL),
  cholesterol_total: lab('2093-3', 'Cholesterol [Mass/volume] in Serum or Plasma', 'mg/dL', 'mg/dL', MG_DL),
  triglycerides: lab('2571-8', 'Triglyceride [Mass/volume] in Serum or Plasma', 'mg/dL', 'mg/dL', MG_DL),
  tsh: lab('3016-3', 'Thyrotropin [Units/volume] in Serum or Plasma', 'u[IU]/mL', 'uIU/mL', [
    { match: /^(uiu\/ml|miu\/l)$/, factor: 1 },
  ]),
};

export const NOT_CODED_ON_PURPOSE: Record<string, string> = {
  ldl: 'The printed name does not say whether LDL was calculated or measured directly, and LOINC has a different code for each.',
  glucose: 'The printed name does not say which specimen was used.',
};

export function normaliseUnit(printed: string): string {
  return printed
    .toLowerCase()
    .replace(/[\s.]/g, '')
    .replace(/[µμ]/g, 'u')
    .replace(/×/g, 'x')
    .replace(/x?10[\^*]?3|x?10³/g, 'k3')
    .replace(/x?10[\^*]?6|x?10⁶/g, 'm6');
}

const clean = (n: number) => Number(n.toPrecision(12));

export function mapLab(fieldName: string, valueNum: number | null, printedUnit: string | null): LabMapping | null {
  const entry = LAB_LOINC[fieldName];
  if (!entry || valueNum === null || !Number.isFinite(valueNum) || !printedUnit) return null;
  const u = normaliseUnit(printedUnit);
  const rule = entry.units.find(r => r.match.test(u));
  if (!rule) return null;
  const value = clean(valueNum * rule.factor);
  return {
    coding: { system: SYS.loinc, code: entry.code, display: entry.display },
    value,
    quantity: { value, unit: entry.ucumDisplay, system: SYS.ucum, code: entry.ucum },
  };
}
