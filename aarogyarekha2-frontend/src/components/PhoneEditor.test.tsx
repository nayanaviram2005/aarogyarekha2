import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Api } from '../lib/types';
import { PhoneEditor } from './PhoneEditor';

const api = (over: Partial<Record<'patientPhone' | 'setPatientPhone', unknown>> = {}) => ({ patientPhone: vi.fn().mockResolvedValue('9776517750'), setPatientPhone: vi.fn().mockImplementation(async (_i: string, p: string | null) => p), ...over }) as unknown as Api & { patientPhone: ReturnType<typeof vi.fn>; setPatientPhone: ReturnType<typeof vi.fn> };

describe('PhoneEditor', () => {
  it('loads the number only when opened, then saves a corrected one', async () => {
    const a = api(); const user = userEvent.setup(); render(<PhoneEditor api={a} patientId="p1" />);
    expect(a.patientPhone).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Phone number' }));
    const box = await screen.findByLabelText('Phone number'); await waitFor(() => expect(box).toHaveValue('9776517750'));
    await user.clear(box); await user.type(box, '9776516750'); await user.click(screen.getByRole('button', { name: 'Save number' }));
    await waitFor(() => expect(a.setPatientPhone).toHaveBeenCalledWith('p1', '9776516750')); expect(await screen.findByText('Phone number saved.')).toBeInTheDocument();
  });
  it('refuses something that is not a number without calling the server, and shows server errors', async () => {
    const a = api({ setPatientPhone: vi.fn().mockRejectedValue(new Error('You are not allowed to change this patient\'s phone number.')) }); const user = userEvent.setup(); render(<PhoneEditor api={a} patientId="p1" />);
    await user.click(screen.getByRole('button', { name: 'Phone number' })); const box = await screen.findByLabelText('Phone number'); await waitFor(() => expect(box).toHaveValue('9776517750'));
    await user.clear(box); await user.type(box, 'abc'); await user.click(screen.getByRole('button', { name: 'Save number' }));
    expect(await screen.findByText('Enter a phone number with 8 to 15 digits.')).toBeInTheDocument(); expect(a.setPatientPhone).not.toHaveBeenCalled();
    await user.clear(box); await user.type(box, '9776516750'); await user.click(screen.getByRole('button', { name: 'Save number' }));
    expect(await screen.findByText(/not allowed to change/)).toBeInTheDocument();
  });
  it('can remove the number', async () => {
    const a = api(); const user = userEvent.setup(); render(<PhoneEditor api={a} patientId="p1" />);
    await user.click(screen.getByRole('button', { name: 'Phone number' })); await user.click(await screen.findByRole('button', { name: 'Remove number' }));
    await waitFor(() => expect(a.setPatientPhone).toHaveBeenCalledWith('p1', null)); expect(await screen.findByText('Phone number removed.')).toBeInTheDocument();
  });
});
