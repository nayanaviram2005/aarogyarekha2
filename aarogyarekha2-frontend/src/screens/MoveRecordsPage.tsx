import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../auth/AuthProvider';
import { Banner } from '../components/Provenance';
import type { AbdmDocumentsResult, ConvertResult, DbConnection, ImportPatientsResult, RecordSample } from '../lib/types';
import {
  buildMapping, choicesFromMapping, DATE_FORMATS, DB_LABEL, DB_PORT, FIELD_LABEL, FIELDS, fieldId, LOSS_TEXT, mappingProblems, safeFileName, suggestChoices,
  type Choices, type FieldDef,
} from '../lib/moveRecords';
import { PaneFrame } from './PaneFrame';
import { useMe } from './meContext';

const GROUP_TITLE = { patient: 'About the patient', encounter: 'About the visit', vitals: 'Measurements taken at the visit' } as const;
const CLINICAL = ['health_worker', 'nurse', 'doctor', 'medical_officer'];
type Step = 'source' | 'map' | 'result';
type Kind = DbConnection['kind'];
const EMPTY_CONN = { kind: 'postgres' as Kind, host: '', port: '', database: '', user: '', password: '', ssl: false };

export function MoveRecordsPage() {
  return <PaneFrame startOn="note" center={<MoveRecords />} context={<div style={{ padding: 16 }}><p className="small muted">Use this to bring patients from a hospital&rsquo;s old system into AarogyaRekha, or to turn its records into the national health record format. Database logins are used for one pull and are never saved.</p></div>} />;
}

function download(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}

function MoveRecords() {
  const { api } = useAuth();
  const me = useMe();
  const [step, setStep] = useState<Step>('source');
  const [source, setSource] = useState<'csv' | 'db'>('csv');
  const [csvText, setCsvText] = useState(''); const [fileName, setFileName] = useState('');
  const [conn, setConn] = useState(EMPTY_CONN); const [query, setQuery] = useState('');
  const [sample, setSample] = useState<RecordSample | null>(null);
  const [name, setName] = useState('My hospital system'); const [choices, setChoices] = useState<Choices>({});
  const [result, setResult] = useState<ConvertResult | null>(null);
  const [org, setOrg] = useState(''); const [author, setAuthor] = useState(''); const [licence, setLicence] = useState('');
  const [abdm, setAbdm] = useState<AbdmDocumentsResult | null>(null);
  const facilities = useMemo(() => (me?.memberships ?? []).filter(m => CLINICAL.includes(m.role)), [me]);
  const [facilityId, setFacilityId] = useState('');
  const [imported, setImported] = useState<ImportPatientsResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null); const [error, setError] = useState<string | null>(null);
  const loadRef = useRef<HTMLInputElement>(null);

  useEffect(() => { if (!facilityId && facilities.length === 1) setFacilityId(facilities[0]!.facilityId); }, [facilities, facilityId]);
  useEffect(() => () => setConn(c => ({ ...c, password: '' })), []);

  const connection = (): DbConnection => ({ kind: conn.kind, host: conn.host.trim(), ...(conn.port.trim() ? { port: Number(conn.port) } : {}), database: conn.database.trim(), user: conn.user.trim(), password: conn.password, ssl: conn.ssl });
  const sourceReady = source === 'csv' ? csvText.trim() !== '' : conn.host.trim() !== '' && conn.database.trim() !== '' && conn.user.trim() !== '' && query.trim() !== '' && (conn.port.trim() === '' || (Number.isInteger(Number(conn.port)) && Number(conn.port) >= 1 && Number(conn.port) <= 65535));
  const problems = mappingProblems(choices);

  async function readFile(f: File | undefined) {
    if (!f) return;
    if (f.size > 8 * 1024 * 1024) { setError('That file is larger than 8 MB. Export a smaller part of it.'); return; }
    setError(null); setCsvText(await f.text()); setFileName(f.name);
  }

  async function readSample() {
    if (!api) return;
    setBusy('sample'); setError(null);
    try {
      const s = source === 'csv' ? await api.csvSample(csvText) : await api.sqlSample(connection(), query.trim());
      setSample(s); setChoices(suggestChoices(s.columns)); setResult(null); setAbdm(null); setImported(null); setStep('map');
    } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  }

  async function convert() {
    if (!api || problems.some(p => !p.includes('is used for'))) return;
    setBusy('convert'); setError(null);
    try {
      const mapping = buildMapping(name, choices);
      const r = source === 'csv' ? await api.convertCsv(mapping, csvText) : await api.convertSql(mapping, connection(), query.trim());
      setResult(r); setAbdm(null); setImported(null); setStep('result');
      if (source === 'db') setConn(c => ({ ...c, password: '' }));
    } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  }

  async function makeAbdm() {
    if (!api || !result) return;
    setBusy('abdm'); setError(null);
    try { setAbdm(await api.abdmDocuments({ bundle: result.bundle, organizationName: org.trim(), authorName: author.trim(), ...(licence.trim() ? { licenceNumber: licence.trim() } : {}) })); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  }

  async function addPatients() {
    if (!api || !result || !facilityId) return;
    setBusy('import'); setError(null);
    try { setImported(await api.importPatients(result.bundle, facilityId)); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  }

  async function loadMapping(f: File | undefined) {
    if (!f) return;
    try {
      const parsed = choicesFromMapping(JSON.parse(await f.text()));
      if (!parsed) { setError('That file is not a saved mapping from this screen.'); return; }
      const have = new Set(sample?.columns ?? []);
      const kept: Choices = {}; let dropped = 0;
      for (const [k, v] of Object.entries(parsed.choices)) { if (v && have.has(v.column)) kept[k] = v; else dropped++; }
      setName(parsed.name); setChoices(kept); setError(dropped ? `${dropped} saved choice${dropped === 1 ? '' : 's'} named a column that is not in this data, so ${dropped === 1 ? 'it was' : 'they were'} left out.` : null);
    } catch { setError('That file could not be read as a saved mapping.'); }
  }

  const setChoice = (f: FieldDef, patch: Partial<NonNullable<Choices[string]>> | null) => setChoices(c => ({ ...c, [fieldId(f)]: patch === null ? undefined : { ...(c[fieldId(f)] ?? { column: '' }), ...patch } }));
  const verdict = (v: AbdmDocumentsResult['validation']) => ({ ok: v.filter(x => x.valid).length, bad: v.filter(x => !x.valid).length, warn: v.reduce((n, x) => n + x.issues.filter(i => i.severity === 'warning').length, 0) });

  return (
    <>
      <header><h2>Move records in</h2><p className="muted small">Bring patients from an old system into AarogyaRekha, or turn its records into the national health record format.</p></header>
      {error && <Banner kind="error" title="Something needs attention">{error}</Banner>}

      <ol className="small muted" style={{ display: 'flex', gap: 16, listStyle: 'none', padding: 0, margin: 0, flexWrap: 'wrap' }} aria-label="Steps">
        {([['source', '1. Where the records are'], ['map', '2. Match the columns'], ['result', '3. Check and use the result']] as const).map(([s, label]) => <li key={s} aria-current={step === s ? 'step' : undefined} style={{ fontWeight: step === s ? 600 : 400, color: step === s ? 'var(--ink)' : undefined }}>{label}</li>)}
      </ol>

      {step === 'source' && (
        <section className="block" aria-label="Where the records are">
          <div className="block__head"><h3>Where are the records?</h3></div>
          <div className="block__body">
            <div role="radiogroup" aria-label="Kind of source" style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
              <label className="small"><input type="radio" name="src" checked={source === 'csv'} onChange={() => setSource('csv')} /> A spreadsheet file (CSV)</label>
              <label className="small"><input type="radio" name="src" checked={source === 'db'} onChange={() => setSource('db')} /> A hospital database</label>
            </div>

            {source === 'csv' && (
              <div className="field">
                <label htmlFor="mr-file">Spreadsheet saved as CSV</label>
                <input id="mr-file" className="input" type="file" accept=".csv,.txt,text/csv" onChange={e => void readFile(e.target.files?.[0])} />
                <span className="hint">{fileName ? `${fileName} is ready.` : 'In Excel, choose Save as, then CSV. The first row must hold the column names. Up to 8 MB.'}</span>
              </div>
            )}

            {source === 'db' && (
              <>
                <Banner kind="info" title="The login is not saved">It is used once to read the records and is cleared from this screen as soon as the records are converted. Use a login that can only read.</Banner>
                <div className="row">
                  <div className="field"><label htmlFor="mr-kind">Database type</label>
                    <select id="mr-kind" className="select" value={conn.kind} onChange={e => setConn(c => ({ ...c, kind: e.target.value as Kind, port: '' }))}>{(Object.keys(DB_LABEL) as Kind[]).map(k => <option key={k} value={k}>{DB_LABEL[k]}</option>)}</select></div>
                  <div className="field"><label htmlFor="mr-host">Server address</label><input id="mr-host" className="input" value={conn.host} onChange={e => setConn(c => ({ ...c, host: e.target.value }))} placeholder="for example 10.0.0.5" autoComplete="off" /></div>
                  <div className="field"><label htmlFor="mr-port">Port</label><input id="mr-port" className="input input--num" inputMode="numeric" value={conn.port} onChange={e => setConn(c => ({ ...c, port: e.target.value.replace(/\D/g, '') }))} placeholder={String(DB_PORT[conn.kind])} /></div>
                </div>
                <div className="row">
                  <div className="field"><label htmlFor="mr-db">Database name</label><input id="mr-db" className="input" value={conn.database} onChange={e => setConn(c => ({ ...c, database: e.target.value }))} autoComplete="off" /></div>
                  <div className="field"><label htmlFor="mr-user">User name</label><input id="mr-user" className="input" value={conn.user} onChange={e => setConn(c => ({ ...c, user: e.target.value }))} autoComplete="off" /></div>
                  <div className="field"><label htmlFor="mr-pw">Password</label><input id="mr-pw" className="input" type="password" value={conn.password} onChange={e => setConn(c => ({ ...c, password: e.target.value }))} autoComplete="new-password" /></div>
                </div>
                <label className="small"><input type="checkbox" checked={conn.ssl} onChange={e => setConn(c => ({ ...c, ssl: e.target.checked }))} /> The connection must be encrypted</label>
                <div className="field"><label htmlFor="mr-q">Which records to read</label>
                  <textarea id="mr-q" className="textarea" rows={5} value={query} onChange={e => setQuery(e.target.value)} placeholder="SELECT uhid, name, sex, dob, visit_date, complaint FROM opd_visits" spellCheck={false} />
                  <span className="hint">One SELECT that returns a row for each visit (or each patient). Only reading is allowed, and no more than 5,000 rows are taken.</span></div>
              </>
            )}

            <div><button type="button" className="btn btn--primary" disabled={!sourceReady || busy !== null} onClick={() => void readSample()}>{busy === 'sample' ? 'Reading…' : 'Read a sample'}</button></div>
          </div>
        </section>
      )}

      {step === 'map' && sample && (
        <>
          <section className="block" aria-label="Sample of your data">
            <div className="block__head"><h3>A sample of your data</h3><span className="grow" /><span className="tiny muted">{sample.totalRows !== undefined ? `${sample.totalRows} rows in the file` : `${sample.rows.length} rows shown`}</span></div>
            <div className="block__body block__body--flush" style={{ overflowX: 'auto' }}>
              <table className="table"><thead><tr>{sample.columns.map(c => <th key={c} scope="col">{c}</th>)}</tr></thead>
                <tbody>{sample.rows.slice(0, 3).map((r, i) => <tr key={i}>{sample.columns.map(c => <td key={c}>{r[c] === null || r[c] === undefined ? '' : String(r[c]).slice(0, 40)}</td>)}</tr>)}</tbody></table>
            </div>
            {sample.problems && sample.problems.length > 0 && <div className="block__body"><Banner kind="warn" title="The file has some oddities">{sample.problems.slice(0, 4).join(' ')}</Banner></div>}
          </section>

          <section className="block" aria-label="Match the columns">
            <div className="block__head"><h3>Match your columns to ours</h3><span className="grow" />
              <button type="button" className="btn btn--small btn--quiet" onClick={() => setChoices(suggestChoices(sample.columns))}>Guess again</button>
              <button type="button" className="btn btn--small btn--quiet" onClick={() => download(`${safeFileName(name)}-mapping.json`, buildMapping(name, choices))}>Save these choices</button>
              <button type="button" className="btn btn--small btn--quiet" onClick={() => loadRef.current?.click()}>Use saved choices</button>
              <input ref={loadRef} type="file" accept=".json,application/json" hidden aria-label="Saved choices file" onChange={e => { void loadMapping(e.target.files?.[0]); e.target.value = ''; }} />
            </div>
            <div className="block__body">
              <div className="field"><label htmlFor="mr-name">Name for this set of choices</label><input id="mr-name" className="input" value={name} maxLength={120} onChange={e => setName(e.target.value)} /></div>
              {(['patient', 'encounter', 'vitals'] as const).map(g => (
                <fieldset key={g} style={{ border: 0, padding: 0, margin: 0 }}>
                  <legend style={{ fontWeight: 600, fontSize: 'var(--fs-14)', marginBottom: 8 }}>{GROUP_TITLE[g]}</legend>
                  <table className="table"><tbody>
                    {FIELDS.filter(f => f.group === g).map(f => {
                      const c = choices[fieldId(f)];
                      return (
                        <tr key={fieldId(f)}>
                          <th scope="row" style={{ fontWeight: 500, width: '34%' }}><label htmlFor={`mr-${fieldId(f)}`}>{f.label}{f.required && <span className="tiny muted"> (needed)</span>}</label></th>
                          <td><select id={`mr-${fieldId(f)}`} className="select" value={c?.column ?? ''} onChange={e => setChoice(f, e.target.value ? { column: e.target.value } : null)}>
                            <option value="">Not used</option>{sample.columns.map(col => <option key={col} value={col}>{col}</option>)}</select></td>
                          <td style={{ width: '24%' }}>
                            {f.kind === 'date' && c?.column && <select className="select" aria-label={`${f.label} format`} value={c.format ?? ''} onChange={e => setChoice(f, { format: e.target.value || undefined })}><option value="">Work out the date format</option>{DATE_FORMATS.map(d => <option key={d} value={d}>{d}</option>)}</select>}
                            {f.units && c?.column && <select className="select" aria-label={`${f.label} unit`} value={c.unit ?? f.units[0]!.value} onChange={e => setChoice(f, { unit: e.target.value })}>{f.units.map(u => <option key={u.value} value={u.value}>{u.label}</option>)}</select>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody></table>
                </fieldset>
              ))}
              {problems.length > 0 && <Banner kind="warn" title="Before you continue">{problems.map(p => <div key={p}>{p}</div>)}</Banner>}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn" onClick={() => setStep('source')}>Back</button>
                <button type="button" className="btn btn--primary" disabled={busy !== null || problems.some(p => !p.includes('is used for'))} onClick={() => void convert()}>{busy === 'convert' ? 'Converting…' : source === 'db' ? 'Read all records and convert' : 'Convert'}</button>
              </div>
              {source === 'db' && conn.password === '' && <p className="small muted">The password was cleared. Go back and type it again to convert.</p>}
            </div>
          </section>
        </>
      )}

      {step === 'result' && result && (
        <>
          <section className="block" aria-label="What was converted">
            <div className="block__head"><h3>What was converted</h3></div>
            <div className="block__body">
              <p style={{ margin: 0 }}>
                <strong>{result.report.rowsConverted}</strong> of {result.report.rowsRead} rows became <strong>{result.report.patients}</strong> patient{result.report.patients === 1 ? '' : 's'}, <strong>{result.report.encounters}</strong> visit{result.report.encounters === 1 ? '' : 's'} and <strong>{result.report.observations}</strong> measurement{result.report.observations === 1 ? '' : 's'}.
                {result.report.rowsSkipped > 0 && <> {result.report.rowsSkipped} row{result.report.rowsSkipped === 1 ? ' was' : 's were'} left out.</>}
              </p>
              {result.report.unmappedColumns.length > 0 && <p className="small muted" style={{ margin: 0 }}>Columns not carried over: {result.report.unmappedColumns.join(', ')}.</p>}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn" onClick={() => setStep('map')}>Change the matching</button>
                <button type="button" className="btn" onClick={() => download(`${safeFileName(name)}-fhir-bundle.json`, result.bundle)}>Download as FHIR file</button>
                <button type="button" className="btn btn--quiet" onClick={() => download(`${safeFileName(name)}-conversion-report.json`, result.report)}>Download the report</button>
              </div>
            </div>
          </section>

          <section className="block" aria-label="What did not come across">
            <div className="block__head"><h3>What did not come across</h3><span className="grow" /><span className="tiny muted">{result.report.losses.length === 0 ? 'Nothing' : `${Object.values(result.report.lossCounts).reduce((a, b) => a + b, 0)} items`}</span></div>
            {result.report.losses.length === 0 ? <div className="block__body"><p className="small muted" style={{ margin: 0 }}>Every chosen value was read.</p></div> : (
              <>
                <div className="block__body" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{Object.entries(result.report.lossCounts).map(([k, n]) => <span key={k} className="chip chip--warn">{LOSS_TEXT[k] ?? k}: {n}</span>)}</div>
                <div className="block__body block__body--flush" style={{ overflowX: 'auto', maxHeight: 320 }}>
                  <table className="table"><thead><tr><th scope="col">Row</th><th scope="col">Field</th><th scope="col">Your column</th><th scope="col">What happened</th><th scope="col">Value</th></tr></thead>
                    <tbody>{result.report.losses.slice(0, 100).map((l, i) => <tr key={i}><td>{l.row}</td><td>{FIELD_LABEL[l.field] ?? l.field}</td><td>{l.column}</td><td>{LOSS_TEXT[l.reason] ?? l.reason}</td><td>{l.value ?? ''}</td></tr>)}</tbody></table>
                </div>
                {result.report.losses.length > 100 && <div className="block__body"><p className="tiny muted" style={{ margin: 0 }}>The first 100 are shown. Download the report for the rest.</p></div>}
              </>
            )}
          </section>

          <section className="block" aria-label="National health record documents">
            <div className="block__head"><h3>National health record documents (ABDM)</h3></div>
            <div className="block__body">
              <p className="small muted" style={{ margin: 0 }}>Makes one consultation document for each visit. The check below is of the structure only. It is not the official validation, so run the files through that before sharing them.</p>
              <div className="row">
                <div className="field"><label htmlFor="mr-org">Hospital or clinic name</label><input id="mr-org" className="input" value={org} maxLength={160} onChange={e => setOrg(e.target.value)} /></div>
                <div className="field"><label htmlFor="mr-author">Doctor&rsquo;s name</label><input id="mr-author" className="input" value={author} maxLength={120} onChange={e => setAuthor(e.target.value)} /></div>
                <div className="field"><label htmlFor="mr-lic">Doctor&rsquo;s registration number (optional)</label><input id="mr-lic" className="input" value={licence} maxLength={40} onChange={e => setLicence(e.target.value)} /></div>
              </div>
              <div><button type="button" className="btn" disabled={busy !== null || org.trim().length < 2 || author.trim().length < 2} onClick={() => void makeAbdm()}>{busy === 'abdm' ? 'Making…' : 'Make the documents'}</button></div>
              {abdm && (() => {
                const v = verdict(abdm.validation);
                return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <p style={{ margin: 0 }} role="status"><strong>{abdm.documents.length}</strong> document{abdm.documents.length === 1 ? '' : 's'} made. {v.ok} passed the structure check{v.bad > 0 && <>, <strong>{v.bad} did not</strong></>}{v.warn > 0 && <>, with {v.warn} warning{v.warn === 1 ? '' : 's'}</>}. {abdm.skipped.length > 0 && <>{abdm.skipped.length} visit{abdm.skipped.length === 1 ? ' was' : 's were'} skipped.</>}</p>
                    {abdm.validation.some(x => x.issues.length > 0) && <ul className="small" style={{ margin: 0, paddingLeft: 20, maxHeight: 160, overflowY: 'auto' }}>{[...new Set(abdm.validation.flatMap(x => x.issues.map(i => `${i.severity === 'error' ? 'Error' : 'Warning'}: ${i.where}. ${i.message}`)))].slice(0, 12).map(t => <li key={t}>{t}</li>)}</ul>}
                    <div><button type="button" className="btn" disabled={abdm.documents.length === 0} onClick={() => download(`${safeFileName(name)}-abdm-documents.json`, abdm.documents)}>Download the documents</button></div>
                  </div>
                );
              })()}
            </div>
          </section>

          <section className="block" aria-label="Add the patients">
            <div className="block__head"><h3>Add the patients to this app</h3></div>
            <div className="block__body">
              {facilities.length === 0 ? <p className="small muted" style={{ margin: 0 }}>Only clinical staff of a facility can add patients to it. Sign in with such an account to do this step.</p> : (
                <>
                  <p className="small muted" style={{ margin: 0 }}>Adds each patient once. People already registered with the same name and age are skipped. Past visits and measurements are not added, because they would show up as open work. Keep the file for the history.</p>
                  <div className="field" style={{ maxWidth: 360 }}><label htmlFor="mr-fac">Add them to</label>
                    <select id="mr-fac" className="select" value={facilityId} onChange={e => setFacilityId(e.target.value)}><option value="">Choose a facility</option>{facilities.map(f => <option key={f.facilityId} value={f.facilityId}>{f.facilityName ?? f.facilityId}</option>)}</select></div>
                  <div><button type="button" className="btn btn--primary" disabled={busy !== null || !facilityId || result.report.patients === 0} onClick={() => void addPatients()}>{busy === 'import' ? 'Adding…' : `Add ${result.report.patients} patient${result.report.patients === 1 ? '' : 's'}`}</button></div>
                </>
              )}
              {imported && (
                <div role="status" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <p style={{ margin: 0 }}><strong>{imported.created.length}</strong> added, <strong>{imported.skipped.length}</strong> skipped.</p>
                  {imported.skipped.length > 0 && <ul className="small" style={{ margin: 0, paddingLeft: 20, maxHeight: 160, overflowY: 'auto' }}>{imported.skipped.slice(0, 20).map(s => <li key={s.sourceId}>{s.name ?? 'A patient'}: {s.reason}</li>)}</ul>}
                </div>
              )}
            </div>
          </section>

          <div><button type="button" className="btn" onClick={() => { setStep('source'); setSample(null); setResult(null); setAbdm(null); setImported(null); setError(null); }}>Start another</button></div>
        </>
      )}
    </>
  );
}
