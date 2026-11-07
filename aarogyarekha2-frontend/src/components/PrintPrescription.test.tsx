import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Api, EncounterSummary } from '../lib/types';

vi.mock('../screens/meContext', async orig => ({ ...(await orig<typeof import('../screens/meContext')>()), useMe: () => ({ userId: 'n', displayName: 'N', memberships: [{ facilityId: 'f1', facilityName: 'PHC Jatni', facilityType: 'phc', role: 'nurse' }] }) }));
import { PrintPrescription } from './PrintPrescription';

const s = { encounter: { id: 'e1', facility_id: 'f1', language: 'hi', chief_complaint_original: 'सीने में दर्द', chief_complaint_translated: 'Chest pain' }, patient: { id: 'p1', public_ref: 'ARF694B12CC8', full_name: 'G.S. Panigrahi', sex: 'male', birth_date: null, age_years_reported: 52, preferred_language: 'hi' }, queue: { urgency_code: 'red' }, assessment: null } as unknown as EncounterSummary;
afterEach(() => vi.restoreAllMocks());

describe('PrintPrescription', () => {
  it('builds the sheet with the ABHA id and complaint in both languages, then prints', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const api = { patientAbha: vi.fn().mockResolvedValue({ abhaNumber: '91-1234-5678-9012', abhaAddress: null }) } as unknown as Api;
    render(<PrintPrescription api={api} summary={s} doctorName="Dr Rao" />);
    await userEvent.click(screen.getByRole('button', { name: 'Print prescription' }));
    await waitFor(() => expect(print).toHaveBeenCalled());
    const sheet = document.querySelector('.rx-sheet')!; const text = sheet.textContent!;
    for (const t of ['G.S. Panigrahi', 'ARF694B12CC8', '91-1234-5678-9012', 'Immediate (priority 1)', 'सीने में दर्द', 'Chest pain', 'PHC Jatni', 'Dr Rao']) expect(text).toContain(t);
  });
  it('still prints when the ABHA id cannot be loaded', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const api = { patientAbha: vi.fn().mockRejectedValue(new Error('x')) } as unknown as Api;
    render(<PrintPrescription api={api} summary={s} doctorName={null} />);
    await userEvent.click(screen.getByRole('button', { name: 'Print prescription' }));
    await waitFor(() => expect(print).toHaveBeenCalled()); expect(document.querySelector('.rx-sheet')!.textContent).not.toContain('ABHA ID');
  });
});
