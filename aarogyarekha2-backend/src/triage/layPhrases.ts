import { systemOf } from './questionBank.js';
import type { FloorRule } from './types.js';

export const LAY_PHRASES: Record<string, string> = {
  breathing: 'breathing trouble, cough, cold, wheeze, chest congestion, saans phoolna, khansi',
  heart: 'chest pain, palpitations, heart racing, high blood pressure, seene mein dard, dhadkan',
  neuro: 'headache, dizziness, fits, weakness of arm or leg, numbness, sir dard, chakkar',
  fever: 'fever, high temperature, chills, shivering, bukhar, jwara',
  abdomen: 'stomach ache, belly pain, abdominal pain, pet dard, pet mein dard, pete byatha',
  gut: 'vomiting, loose motions, diarrhoea, constipation, acidity, dast, ulti, jhada',
  urinary: 'burning urine, frequent urination, urine problem, peshab mein jalan, mutra jwala',
  gynae: 'period problems, vaginal bleeding, white discharge, pelvic pain, mahwari',
  pregnancy: 'pregnant, pregnancy problem, baby movement, garbhavati',
  child: 'baby, infant, child not feeding, child unwell, bachcha, shishu',
  injury: 'accident, fall, injury, wound, cut, fracture, chot, lagna',
  bleeding: 'bleeding, blood loss, blood in stool or urine, khoon, rakta',
  burns: 'burn, scald, fire injury, jalna',
  bites: 'snake bite, dog bite, insect sting, scorpion, saanp ka katna',
  poison: 'poisoning, swallowed something, overdose, zehar',
  mental: 'anxiety, depression, not sleeping, self-harm thoughts, tension',
  eye: 'eye pain, red eye, blurred vision, watering eyes, aankh dard',
  ent: 'ear pain, sore throat, toothache, nose block, gala dard, kaan dard',
  skin: 'rash, itching, boil, skin patches, red spots, khujli, chamdi',
  bones: 'joint pain, knee pain, back pain, muscle pain, swelling of joint, ghutne mein dard, jodon ka dard',
  metabolic: 'diabetes, high sugar, thirst, weight loss, thyroid, sugar badhna',
  allergy: 'allergy, swelling after medicine or food, hives, reaction',
  medicine: 'medicine side effect, missed tablets, drug reaction',
  general: 'weakness, tiredness, body pain, feeling unwell, kamzori, thakan',
};

export const wordingText = (f: FloorRule): string => `${f.label}. ${f.question}`;
export const layText = (f: FloorRule): string => `${LAY_PHRASES[systemOf(f.sign)] ?? ''}. ${f.label}`;
