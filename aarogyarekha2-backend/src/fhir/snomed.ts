export const SNOMED_SYSTEM = 'http://snomed.info/sct';
export const SNOMED_VERSION = '20250201';

export interface SymptomConcept { code: string; display: string; cues: string[]; except?: string[] }
export interface SymptomCoding { system: typeof SNOMED_SYSTEM; version: typeof SNOMED_VERSION; code: string; display: string }

export const SYMPTOMS: SymptomConcept[] = [
  { code: '386661006', display: 'Fever', cues: ['fevers?', 'feverish', 'high fever', 'pyrexia'] },
  { code: '49727002', display: 'Cough', cues: ['cough', 'coughing'] },
  { code: '25064002', display: 'Headache', cues: ['headaches?', 'head ache', 'head pain'] },
  { code: '21522001', display: 'Abdominal pain', cues: ['abdominal pain', 'stomach pain', 'stomach ?ache', 'tummy pain', 'belly pain', 'abdominal cramps?'] },
  { code: '422400008', display: 'Vomiting', cues: ['vomiting', 'vomits?', 'throwing up'] },
  { code: '422587007', display: 'Nausea', cues: ['nausea', 'nauseous', 'feeling sick'] },
  { code: '62315008', display: 'Diarrhea', cues: ['diarrh?oea', 'diarrhea', 'loose stools?', 'loose motions?', 'watery stools?'] },
  { code: '29857009', display: 'Chest pain', cues: ['chest pain', 'pain in (the )?chest'] },
  { code: '267036007', display: 'Dyspnea', cues: ['shortness of breath', 'breathlessness', 'breathless', 'difficulty (in )?breathing', 'dyspn(o)?ea'] },
  { code: '56018004', display: 'Wheezing', cues: ['wheezing', 'wheeze'] },
  { code: '162397003', display: 'Pain in throat', cues: ['sore throat', 'throat pain', 'pain in (the )?throat'] },
  { code: '64531003', display: 'Nasal discharge', cues: ['runny nose', 'nasal discharge'] },
  { code: '404640003', display: 'Dizziness', cues: ['dizziness', 'dizzy', 'giddiness', 'giddy'] },
  { code: '84229001', display: 'Fatigue', cues: ['fatigue', 'tiredness', 'tired'] },
  { code: '13791008', display: 'Asthenia', cues: ['weakness', 'feeling weak'] },
  { code: '161891005', display: 'Backache', cues: ['back pain', 'backache', 'back ache'] },
  { code: '57676002', display: 'Pain of joint', cues: ['joint pains?', 'arthralgia', 'pain in (the )?joints?'] },
  { code: '68962001', display: 'Muscle pain', cues: ['muscle pains?', 'muscle ache', 'myalgia'] },
  { code: '271807003', display: 'Eruption', cues: ['rash', 'rashes', 'skin rash'] },
  { code: '418290006', display: 'Itching', cues: ['itching', 'itchy', 'itch', 'pruritus'] },
  { code: '111516008', display: 'Blurring of visual image', cues: ['blurred vision', 'blurry vision', 'blurring of vision', 'vision is blurred'] },
  { code: '297142003', display: 'Foot swelling', cues: ['swelling of (both |the )?(feet|foot)', 'foot swelling', 'swollen (feet|foot)'] },
  { code: '17173007', display: 'Excessive thirst', cues: ['increased thirst', 'excessive thirst', 'very thirsty', 'polydipsia'] },
  { code: '162116003', display: 'Increased frequency of urination', cues: ['frequent urination', 'passing urine often', 'urinating often'] },
  { code: '49650001', display: 'Dysuria', cues: ['painful urination', 'burning urination', 'burning urine', 'dysuria', 'burning while passing urine'] },
  { code: '14760008', display: 'Constipation', cues: ['constipation', 'constipated'] },
  { code: '80313002', display: 'Palpitations', cues: ['palpitations?'] },
  { code: '271594007', display: 'Syncope', cues: ['fainting', 'fainted', 'syncope', 'passed out'] },
  { code: '91175000', display: 'Seizure', cues: ['seizures?', 'convulsions?', 'epileptic fit'] },
  { code: '131148009', display: 'Bleeding', cues: ['bleeding'] },
  { code: '289530006', display: 'Vaginal bleeding', cues: ['vaginal bleeding', 'bleeding from (the )?vagina'] },
  { code: '301354004', display: 'Pain of ear', cues: ['earache', 'ear pain', 'pain in (the )?ear'] },
  { code: '27355003', display: 'Toothache', cues: ['toothache', 'tooth pain'] },
  { code: '79890006', display: 'Loss of appetite', cues: ['loss of appetite', 'poor appetite', 'decreased appetite'] },
  { code: '193462001', display: 'Insomnia', cues: ['insomnia', 'unable to sleep', 'cannot sleep', 'difficulty sleeping'] },
  { code: '415690000', display: 'Sweating', cues: ['sweating', 'sweats', 'sweaty'], except: ['night sweats?'] },
  { code: '271823003', display: 'Tachypnea', cues: ['fast breathing', 'rapid breathing', 'breathing fast'] },
  { code: '43724002', display: 'Chill', cues: ['chills', 'shivering'] },
  { code: '18165001', display: 'Jaundice', cues: ['jaundice', 'yellow eyes', 'yellowing of (the )?eyes'] },
  { code: '161882006', display: 'Stiff neck', cues: ['stiff neck', 'neck stiffness'] },
  { code: '41652007', display: 'Pain in eye', cues: ['eye pain', 'pain in (the )?eye'] },
  { code: '703630003', display: 'Red eye', cues: ['red eyes?'] },
  { code: '34436003', display: 'Blood in urine', cues: ['blood in (the )?urine', 'bloody urine', 'haematuria', 'hematuria'] },
];

const NEGATION = /\b(no|not|without|denies|denied|absent|none|nil|never)\b/;
const normalise = (t: string) => t.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

const COMPILED = SYMPTOMS.map(c => ({
  c,
  cues: c.cues.map(cue => new RegExp(`\\b(?:${cue})\\b`, 'g')),
  except: (c.except ?? []).map(e => new RegExp(`\\b(?:${e})\\b`)),
}));

interface Hit { code: string; start: number; end: number }

function findCodes(t: string): string[] {
  const hits: Hit[] = [];
  for (const { c, cues, except } of COMPILED) {
    if (except.some(e => e.test(t))) continue;
    for (const re of cues) for (const m of t.matchAll(re)) hits.push({ code: c.code, start: m.index!, end: m.index! + m[0].length });
  }
  const outer = hits.filter(h => !hits.some(o => o.code !== h.code && o.start <= h.start && o.end >= h.end && (o.end - o.start) > (h.end - h.start)));
  return [...new Set(outer.map(h => h.code))];
}

const coding = (code: string): SymptomCoding => {
  const c = SYMPTOMS.find(s => s.code === code)!;
  return { system: SNOMED_SYSTEM, version: SNOMED_VERSION, code: c.code, display: c.display };
};

export function codeSymptom(text: string | null | undefined): SymptomCoding | null {
  if (!text) return null;
  const t = normalise(text);
  if (!t || NEGATION.test(t)) return null;
  const codes = findCodes(t);
  return codes.length === 1 ? coding(codes[0]!) : null;
}

const CLAUSE_BREAK = /[,;:.\n]|\b(?:and|but|with|also|plus|then)\b/;

export function codeSymptoms(text: string | null | undefined): SymptomCoding[] {
  if (!text) return [];
  const found = new Set<string>();
  for (const clause of text.toLowerCase().split(CLAUSE_BREAK)) {
    const t = normalise(clause);
    if (!t || NEGATION.test(t)) continue;
    for (const code of findCodes(t)) found.add(code);
  }
  return [...found].map(coding);
}
