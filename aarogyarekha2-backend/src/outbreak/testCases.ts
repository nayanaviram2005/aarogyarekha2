import type { AlertLevel, OutbreakCase, SyndromeId } from './detect.js';

export interface TestCase extends OutbreakCase { language: 'en' | 'hi' | 'or'; hoursAgo: number }
export interface Expectation { syndrome: SyndromeId; area: string; level: AlertLevel | null; why: string }

const AGES = [4, 28, 35, 9, 52, 3, 41, 67, 23, 12, 31, 45, 6, 38, 19, 58, 2, 33, 47, 14];
const SEX = ['female', 'male', 'male', 'female', 'female', 'male', 'female', 'male', 'female', 'male'];

const DIARRHOEA = [
  'watery loose motions since morning', 'vomiting and diarrhoea since last night', 'loose motions 6 times today and feeling weak',
  'stomach pain with watery stool', 'repeated vomiting and loose motions', 'diarrhoea for two days, cannot keep water down',
  'child has loose motions and is vomiting', 'watery diarrhoea and cramps', 'vomiting with rice water like loose motions',
  'loose motions and dizziness after drinking tube well water',
];
const DIARRHOEA_HI = ['दस्त और उल्टी', 'dast aur ulti'];
const DIARRHOEA_OR = ['ଝାଡ଼ା ଓ ବାନ୍ତି'];
const JAUNDICE = ['yellow eyes and weakness', 'yellow urine and loss of appetite', 'eyes turned yellow, vomiting', 'jaundice since three days'];
const ACUTE_FEVER = ['fever with body ache and headache', 'high fever with chills since two days', 'fever with severe headache and joint pain', 'fever and body pain, feeling very tired', 'fever with chills every evening', 'fever with pain behind the eyes'];
const RESP_FEVER = ['fever and cough for three days', 'fever with sore throat and cough', 'cough, cold and fever', 'fever and difficulty breathing', 'fever with runny nose and cough', 'cough with fever since yesterday'];

let n = 0;
function make(village: string, text: string, language: TestCase['language'], hoursAgo: number, pin: string): TestCase {
  n++;
  const id = `test-${String(n).padStart(2, '0')}`;
  return { id, patientId: `p-${id}`, at: '', text, language, hoursAgo, village, pincode: pin, district: 'Test district', ageYears: AGES[n % AGES.length]!, sex: SEX[n % SEX.length]! };
}

function build(): TestCase[] {
  n = 0;
  const out: TestCase[] = [];
  const spread = (village: string, pin: string, pool: string[], hours: number[], hindi: string[] = [], odia: string[] = []) => {
    hours.forEach((h, i) => {
      if (hindi.length && i === 3) out.push(make(village, hindi[0]!, 'hi', h, pin));
      else if (hindi.length > 1 && i === 9) out.push(make(village, hindi[1]!, 'hi', h, pin));
      else if (odia.length && i === 6) out.push(make(village, odia[0]!, 'or', h, pin));
      else out.push(make(village, pool[i % pool.length]!, 'en', h, pin));
    });
  };

  spread('Kantapada', '754001', DIARRHOEA, [220, 200, 150, 140, 100, 92, 80, 70, 60, 52, 44, 38, 30, 26, 22, 18, 14, 10, 8, 6, 3, 1], DIARRHOEA_HI, DIARRHOEA_OR);
  spread('Nuagaon', '754002', DIARRHOEA, [150, 130, 110, 90, 70, 50, 30]);
  spread('Rampur', '754003', DIARRHOEA, [60, 30, 10]);
  spread('Balia', '754004', DIARRHOEA, [100, 20]);
  spread('Kantapada', '754001', JAUNDICE, [120, 100, 70, 30]);
  spread('Rampur', '754003', ACUTE_FEVER, [150, 126, 100, 74, 52, 30]);
  spread('Balia', '754004', RESP_FEVER, [150, 130, 110, 90, 70, 40]);

  return out;
}

export const TEST_CASE_COUNT = 50;

export function testCases(now: number = Date.now()): TestCase[] {
  return build().map(c => ({ ...c, at: new Date(now - c.hoursAgo * 3_600_000).toISOString() }));
}

export const EXPECTED: Expectation[] = [
  { syndrome: 'diarrhoeal', area: 'Kantapada', level: 'possible_outbreak', why: '20 cases in 7 days, most in the last 3 days' },
  { syndrome: 'diarrhoeal', area: 'Nuagaon', level: 'cluster', why: '7 cases in 7 days, above 5' },
  { syndrome: 'diarrhoeal', area: 'Rampur', level: 'watch', why: '3 cases, the lowest level that raises a flag' },
  { syndrome: 'diarrhoeal', area: 'Balia', level: null, why: '2 cases, below the watch level, no alert' },
  { syndrome: 'jaundice', area: 'Kantapada', level: 'watch', why: '4 cases of yellow eyes next to the diarrhoea cluster, same village' },
  { syndrome: 'acute_fever', area: 'Rampur', level: 'cluster', why: '6 fever cases with body ache in 5 days' },
  { syndrome: 'respiratory_fever', area: 'Balia', level: 'cluster', why: '6 fever with cough cases in 6 days' },
];
