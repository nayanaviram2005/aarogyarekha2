import type { Observation } from 'fhir/r4';
import { SYS } from './codes.js';
import { mapLab } from './labCodes.js';

export interface LabFieldRow {
  id: string;
  field_name: string;
  value_text: string | null;
  value_num: number | null;
  unit: string | null;
  reference_range_text: string | null;
  printed_flag: 'low' | 'high' | 'abnormal' | 'normal' | null;
  verified_by: string | null;
  verified_at: string | null;
}

const INTERPRETATION_SYSTEM = 'http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation';
const FLAG_CODE = { high: 'H', low: 'L', abnormal: 'A', normal: 'N' } as const;
const FLAG_TEXT = { high: 'High', low: 'Low', abnormal: 'Abnormal', normal: 'Normal' } as const;

const readable = (fieldName: string) => fieldName.replace(/_/g, ' ');

export function toFhirLabs(patientId: string, encounterId: string, rows: LabFieldRow[]): Observation[] {
  const out: Observation[] = [];
  for (const r of rows) {
    if (!r.verified_by || !r.verified_at) continue;
    const mapped = mapLab(r.field_name, r.value_num, r.unit);
    const o: Observation = {
      resourceType: 'Observation',
      id: r.id,
      status: 'final',
      category: [{ coding: [{ system: SYS.observationCategory, code: 'laboratory' }] }],
      code: mapped ? { coding: [mapped.coding], text: readable(r.field_name) } : { text: readable(r.field_name) },
      subject: { reference: `Patient/${patientId}` },
      encounter: { reference: `Encounter/${encounterId}` },
      issued: r.verified_at,
    };
    if (mapped) o.valueQuantity = mapped.quantity;
    else if (r.value_num !== null && Number.isFinite(r.value_num)) o.valueQuantity = { value: r.value_num, ...(r.unit ? { unit: r.unit } : {}) };
    else if (r.value_text) o.valueString = r.value_text;
    else continue;
    if (r.reference_range_text) o.referenceRange = [{ text: r.reference_range_text }];
    if (r.printed_flag) o.interpretation = [{ coding: [{ system: INTERPRETATION_SYSTEM, code: FLAG_CODE[r.printed_flag] }], text: `${FLAG_TEXT[r.printed_flag]}, as printed on the report` }];
    o.note = [{ text: 'Read from an uploaded report and confirmed by a person. The system did not judge this value.' }];
    out.push(o);
  }
  return out;
}
