import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me } from '../lib/types';

const h = vi.hoisted(() => ({ api: null as unknown, me: null as unknown }));
vi.mock('../auth/AuthProvider', () => ({ useAuth: () => ({ api: h.api }) }));
vi.mock('./meContext', () => ({ useMe: () => h.me }));
vi.mock('./PaneFrame', () => ({ PaneFrame: ({ center }: { center: React.ReactNode }) => <div>{center}</div> }));
import { MoveRecordsPage } from './MoveRecordsPage';

const sample = { columns: ['UHID', 'Patient Name', 'Gender', 'DOB', 'Visit Date', 'Temp'], rows: [{ UHID: 'A1', 'Patient Name': 'Meera Das', Gender: 'F', DOB: '04/05/1990', 'Visit Date': '02/10/2026', Temp: '99.5' }], totalRows: 1 };
const report = { mapping: 'My hospital system', rowsRead: 3, rowsConverted: 2, rowsSkipped: 1, patients: 2, encounters: 2, observations: 1, unmappedColumns: ['Notes'], losses: [{ row: 2, field: 'patient.birthDate', column: 'DOB', reason: 'invalid', value: '31/02/1990' }], lossCounts: { invalid: 1 } };
const me = (role = 'facility_admin'): Me => ({ displayName: null, memberships: [{ facilityId: 'f1', facilityName: 'Khordha PHC', facilityType: 'phc', role }] } as unknown as Me);
const mk = (over: Record<string, unknown> = {}) => ({
  csvSample: vi.fn().mockResolvedValue(sample), sqlSample: vi.fn().mockResolvedValue({ ...sample, kind: 'postgres' }),
  convertCsv: vi.fn().mockResolvedValue({ bundle: { resourceType: 'Bundle' }, report }), convertSql: vi.fn().mockResolvedValue({ bundle: { resourceType: 'Bundle' }, report }),
  abdmDocuments: vi.fn().mockResolvedValue({ documents: [{}, {}], skipped: [], validation: [{ valid: true, issues: [{ severity: 'warning', where: 'Patient.identifier', message: 'No ABHA number or address.' }], note: '' }, { valid: true, issues: [], note: '' }], validatedAgainstAbdm: false }),
  importPatients: vi.fn().mockResolvedValue({ created: [{ sourceId: 's1', id: 'p1', publicRef: 'R1' }], skipped: [{ sourceId: 's2', name: 'Ravi Kumar', reason: 'Someone with the same name and age is already registered.' }], visitsNotImported: 2, note: '' }),
  ...over,
});
const csvFile = () => new File(['UHID,Patient Name\nA1,Meera Das'], 'opd.csv', { type: 'text/csv' });

beforeEach(() => { h.api = mk(); h.me = me(); URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn(); });

async function toMapStep(user: ReturnType<typeof userEvent.setup>) {
  await user.upload(screen.getByLabelText('Spreadsheet saved as CSV'), csvFile());
  await waitFor(() => expect(screen.getByText('opd.csv is ready.')).toBeInTheDocument());
  await user.click(screen.getByRole('button', { name: 'Read a sample' }));
  await screen.findByText('Match your columns to ours');
}

describe('Move records in', () => {
  it('reads a spreadsheet, shows a sample, and guesses the columns', async () => {
    const user = userEvent.setup(); render(<MoveRecordsPage />); await toMapStep(user);
    expect((h.api as { csvSample: ReturnType<typeof vi.fn> }).csvSample).toHaveBeenCalledWith('UHID,Patient Name\nA1,Meera Das');
    expect(screen.getByLabelText(/Patient number in your system/)).toHaveValue('UHID'); expect(screen.getByLabelText(/Full name/)).toHaveValue('Patient Name');
    expect(screen.getByLabelText('Sex')).toHaveValue('Gender'); expect(screen.getByLabelText('Date of birth')).toHaveValue('DOB'); expect(screen.getByLabelText('Temperature')).toHaveValue('Temp');
  });
  it('asks for the missing essentials and will not convert until they are chosen', async () => {
    const user = userEvent.setup(); render(<MoveRecordsPage />); await toMapStep(user);
    await user.selectOptions(screen.getByLabelText(/Full name/), '');
    expect(screen.getByText(/name\./)).toBeInTheDocument(); expect(screen.getByRole('button', { name: 'Convert' })).toBeDisabled();
  });
  it('sends the chosen mapping with temperature in Fahrenheit, then shows the result and what did not come across', async () => {
    const user = userEvent.setup(); render(<MoveRecordsPage />); await toMapStep(user);
    await user.selectOptions(screen.getByLabelText('Temperature unit'), 'f');
    await user.selectOptions(screen.getByLabelText('Date of birth format'), 'dd/MM/yyyy');
    await user.click(screen.getByRole('button', { name: 'Convert' }));
    await screen.findByText('What was converted');
    const [mapping, csv] = (h.api as { convertCsv: ReturnType<typeof vi.fn> }).convertCsv.mock.calls[0]!;
    expect(csv).toBe('UHID,Patient Name\nA1,Meera Das');
    expect(mapping.vitals.temperature_c).toEqual({ column: 'Temp', transform: 'fahrenheit_to_c' }); expect(mapping.patient.birthDate).toEqual({ column: 'DOB', transform: 'date', format: 'dd/MM/yyyy' });
    expect(screen.getByText(/of 3 rows became/)).toBeInTheDocument(); expect(screen.getByText(/Columns not carried over: Notes/)).toBeInTheDocument();
    expect(screen.getByText('Not in a form this app can read', { selector: 'td' })).toBeInTheDocument(); expect(screen.getByText('Date of birth', { selector: 'td' })).toBeInTheDocument(); expect(screen.getByText('31/02/1990')).toBeInTheDocument();
  });
  it('makes ABDM documents from the result and says the check is of structure only', async () => {
    const user = userEvent.setup(); render(<MoveRecordsPage />); await toMapStep(user); await user.click(screen.getByRole('button', { name: 'Convert' })); await screen.findByText('What was converted');
    const make = screen.getByRole('button', { name: 'Make the documents' }); expect(make).toBeDisabled();
    await user.type(screen.getByLabelText('Hospital or clinic name'), 'Khordha PHC'); await user.type(screen.getByLabelText(/Doctor.s name/), 'Dr A Rao'); await user.click(make);
    expect(await screen.findByText(/2 passed the structure check/)).toBeInTheDocument(); expect(screen.getByText(/with 1 warning/)).toBeInTheDocument(); expect(screen.getByText(/not the official validation/)).toBeInTheDocument();
    expect((h.api as { abdmDocuments: ReturnType<typeof vi.fn> }).abdmDocuments).toHaveBeenCalledWith({ bundle: { resourceType: 'Bundle' }, organizationName: 'Khordha PHC', authorName: 'Dr A Rao' });
    expect(screen.getByRole('button', { name: 'Download the documents' })).toBeEnabled();
  });
  it('adds the patients for clinical staff and lists who was skipped by name', async () => {
    h.me = me('nurse'); const user = userEvent.setup(); render(<MoveRecordsPage />); await toMapStep(user); await user.click(screen.getByRole('button', { name: 'Convert' })); await screen.findByText('What was converted');
    await user.click(screen.getByRole('button', { name: 'Add 2 patients' }));
    expect(await screen.findByText(/Ravi Kumar: Someone with the same name/)).toBeInTheDocument();
    expect((h.api as { importPatients: ReturnType<typeof vi.fn> }).importPatients).toHaveBeenCalledWith({ resourceType: 'Bundle' }, 'f1');
  });
  it('tells an administrator who is not clinical staff that this step needs a clinical account', async () => {
    const user = userEvent.setup(); render(<MoveRecordsPage />); await toMapStep(user); await user.click(screen.getByRole('button', { name: 'Convert' })); await screen.findByText('What was converted');
    expect(screen.getByText(/Only clinical staff of a facility can add patients/)).toBeInTheDocument(); expect(screen.queryByRole('button', { name: /^Add \d/ })).toBeNull();
  });
  it('shows the server’s plain message when the sample cannot be read', async () => {
    h.api = mk({ csvSample: vi.fn().mockRejectedValue(new Error('The file has no rows.')) }); const user = userEvent.setup(); render(<MoveRecordsPage />);
    await user.upload(screen.getByLabelText('Spreadsheet saved as CSV'), csvFile()); await user.click(await screen.findByRole('button', { name: 'Read a sample' }));
    expect(await screen.findByText('The file has no rows.')).toBeInTheDocument(); expect(screen.getByText('Where are the records?')).toBeInTheDocument();
  });
});

describe('Move records in, from a database', () => {
  async function fill(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByLabelText('A hospital database'));
    await user.selectOptions(screen.getByLabelText('Database type'), 'mysql');
    await user.type(screen.getByLabelText('Server address'), '10.0.0.5'); await user.type(screen.getByLabelText('Database name'), 'hmis'); await user.type(screen.getByLabelText('User name'), 'reader'); await user.type(screen.getByLabelText('Password'), 'pw-123');
    await user.type(screen.getByLabelText('Which records to read'), 'SELECT * FROM visits');
  }
  it('needs address, database, user and a query, shows the right default port, and sends the login with the sample request', async () => {
    const user = userEvent.setup(); render(<MoveRecordsPage />); await user.click(screen.getByLabelText('A hospital database'));
    expect(screen.getByRole('button', { name: 'Read a sample' })).toBeDisabled(); await user.selectOptions(screen.getByLabelText('Database type'), 'sqlserver'); expect(screen.getByLabelText('Port')).toHaveAttribute('placeholder', '1433');
    await user.selectOptions(screen.getByLabelText('Database type'), 'mysql'); await fill(user);
    await user.click(screen.getByRole('button', { name: 'Read a sample' })); await screen.findByText('Match your columns to ours');
    expect((h.api as { sqlSample: ReturnType<typeof vi.fn> }).sqlSample).toHaveBeenCalledWith({ kind: 'mysql', host: '10.0.0.5', database: 'hmis', user: 'reader', password: 'pw-123', ssl: false }, 'SELECT * FROM visits');
  });
  it('clears the password from the screen once the records are converted', async () => {
    const user = userEvent.setup(); render(<MoveRecordsPage />); await fill(user); await user.click(screen.getByRole('button', { name: 'Read a sample' })); await screen.findByText('Match your columns to ours');
    await user.click(screen.getByRole('button', { name: 'Read all records and convert' })); await screen.findByText('What was converted');
    const call = (h.api as { convertSql: ReturnType<typeof vi.fn> }).convertSql.mock.calls[0]!; expect(call[1].password).toBe('pw-123'); expect(call[2]).toBe('SELECT * FROM visits');
    await user.click(screen.getByRole('button', { name: 'Start another' })); expect(screen.getByLabelText('Password')).toHaveValue('');
  });
  it('says so, in the server’s words, when the database refuses the login', async () => {
    h.api = mk({ sqlSample: vi.fn().mockRejectedValue(new Error('The database refused that user name or password.')) }); const user = userEvent.setup(); render(<MoveRecordsPage />); await fill(user);
    await user.click(screen.getByRole('button', { name: 'Read a sample' })); expect(await screen.findByText('The database refused that user name or password.')).toBeInTheDocument();
    within(screen.getByRole('alert')).getByText('Something needs attention');
  });
});
