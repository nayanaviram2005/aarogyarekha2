import type { System } from './questionBank.js';

export interface Concept { id: string; system: System; parent: string | null; label: string; synonyms: string[] }

const SYSTEM_LABEL: Record<System, string> = {
  breathing: 'Breathing and chest', heart: 'Heart and circulation', neuro: 'Brain and nerves', fever: 'Fever and infection', abdomen: 'Abdomen',
  gut: 'Stomach and bowels', urinary: 'Urinary', gynae: 'Women\'s health', pregnancy: 'Pregnancy', child: 'Child and baby', injury: 'Injury', bleeding: 'Bleeding',
  burns: 'Burns', bites: 'Bites and stings', poison: 'Poisoning', mental: 'Mental health', eye: 'Eye', ent: 'Ear, nose, throat and teeth', skin: 'Skin',
  bones: 'Bones, joints and muscles', metabolic: 'Sugar, thyroid and weight', allergy: 'Allergy', medicine: 'Medicines', general: 'General unwell',
};

const ROWS: [string, System, string | null, string, string][] = [
  ['cough', 'breathing', null, 'Cough', 'khansi; खांसी; cough and cold; dry cough; wet cough'],
  ['cold', 'breathing', 'cough', 'Cold', 'runny nose; sardi; सर्दी; common cold; sneezing'],
  ['breathlessness', 'breathing', null, 'Breathlessness', 'difficulty breathing; saans phoolna; सांस फूलना; wheeze; short of breath'],
  ['asthma', 'breathing', 'breathlessness', 'Wheeze or asthma attack', 'dama; दमा; whistling chest'],
  ['chest_pain', 'heart', null, 'Chest pain', 'seene mein dard; सीने में दर्द; chest tightness; chest heaviness'],
  ['palpitations', 'heart', null, 'Palpitations', 'heart racing; dhadkan; धड़कन; irregular heartbeat'],
  ['high_bp', 'heart', null, 'High blood pressure', 'bp high; raktachap; उच्च रक्तचाप; hypertension'],
  ['swollen_legs', 'heart', null, 'Swollen legs', 'pedal oedema; pair mein sujan; पैरों में सूजन'],
  ['headache', 'neuro', null, 'Headache', 'sir dard; सिर दर्द; migraine; head pain'],
  ['dizziness', 'neuro', null, 'Dizziness', 'chakkar; चक्कर; giddiness; vertigo; faint'],
  ['fits', 'neuro', null, 'Fits or seizures', 'convulsion; daura; दौरा; epilepsy'],
  ['weakness_limb', 'neuro', null, 'Weakness or numbness of arm or leg', 'paralysis; face drooping; slurred speech; tingling'],
  ['fever', 'fever', null, 'Fever', 'bukhar; बुखार; high temperature; chills; jwara'],
  ['fever_rash', 'fever', 'fever', 'Fever with rash', 'dengue season; red spots with fever; measles'],
  ['stomach_pain', 'abdomen', null, 'Stomach pain', 'pet dard; पेट दर्द; belly pain; abdominal pain; pete byatha'],
  ['right_lower_pain', 'abdomen', 'stomach_pain', 'Pain in the right lower belly', 'appendix pain; lower right abdomen'],
  ['gall_pain', 'abdomen', 'stomach_pain', 'Pain in the upper right belly', 'gallbladder; pain after fatty food; yellow eyes'],
  ['vomiting', 'gut', null, 'Vomiting', 'ulti; उल्टी; nausea; throwing up'],
  ['diarrhoea', 'gut', null, 'Loose motions', 'dast; दस्त; diarrhoea; watery stools; jhada'],
  ['constipation', 'gut', null, 'Constipation', 'kabz; कब्ज; hard stools'],
  ['acidity', 'gut', null, 'Acidity or heartburn', 'gas; burning in the stomach; indigestion; khatta dakar'],
  ['burning_urine', 'urinary', null, 'Burning while passing urine', 'peshab mein jalan; पेशाब में जलन; urine infection; mutra jwala'],
  ['no_urine', 'urinary', null, 'Unable to pass urine', 'retention; urine blocked'],
  ['period_problem', 'gynae', null, 'Period problems', 'mahwari; माहवारी; heavy periods; missed periods; irregular periods'],
  ['vaginal_discharge', 'gynae', null, 'Vaginal discharge', 'white discharge; safed pani'],
  ['pregnancy_pain', 'pregnancy', null, 'Pregnancy complaint', 'pregnant; garbhavati; गर्भवती; baby not moving; bleeding in pregnancy'],
  ['child_unwell', 'child', null, 'Baby or child unwell', 'bachcha; बच्चा; infant not feeding; child not drinking; shishu'],
  ['child_diarrhoea', 'child', 'child_unwell', 'Child with loose motions', 'baby diarrhoea; child will not drink; dehydration'],
  ['child_cough', 'child', 'child_unwell', 'Child with cough or fast breathing', 'croup; barking cough; baby breathing fast'],
  ['accident', 'injury', null, 'Accident or fall', 'chot; चोट; road accident; fall from height; bike accident'],
  ['head_injury', 'injury', 'accident', 'Head injury', 'hit head; blow to the head; sir par chot'],
  ['wound', 'injury', null, 'Cut or wound', 'ghav; घाव; laceration; bleeding wound'],
  ['bleeding', 'bleeding', null, 'Bleeding', 'khoon; खून; blood loss; blood in stool; blood in urine; nosebleed'],
  ['cough_blood', 'bleeding', 'bleeding', 'Coughing blood', 'blood in sputum; haemoptysis'],
  ['burn', 'burns', null, 'Burn or scald', 'jalna; जलना; fire injury; hot water burn'],
  ['snake_bite', 'bites', null, 'Snake bite', 'saanp ka katna; सांप; venom'],
  ['dog_bite', 'bites', null, 'Dog or animal bite', 'kutta; कुत्ता काटना; monkey bite; rabies'],
  ['sting', 'bites', null, 'Insect or scorpion sting', 'bichhu; बिच्छू; bee sting; wasp'],
  ['poisoning', 'poison', null, 'Poisoning', 'zehar; ज़हर; swallowed pesticide; overdose; swallowed something'],
  ['anxiety', 'mental', null, 'Anxiety or low mood', 'tension; depression; not sleeping; sadness; panic'],
  ['self_harm', 'mental', null, 'Thoughts of self-harm', 'wants to die; suicide; hurting oneself'],
  ['eye_pain', 'eye', null, 'Eye pain or redness', 'aankh dard; आंख दर्द; red eye; watering eyes; itchy eyes'],
  ['vision_loss', 'eye', null, 'Blurred or lost vision', 'cannot see; dhundhla; blurry vision'],
  ['ear_pain', 'ent', null, 'Ear pain or discharge', 'kaan dard; कान दर्द; ear discharge; hearing loss'],
  ['sore_throat', 'ent', null, 'Sore throat', 'gala dard; गला दर्द; difficulty swallowing; tonsils; hoarse voice'],
  ['toothache', 'ent', null, 'Toothache or swollen gums', 'daant dard; दांत दर्द; swollen cheek; bleeding gums'],
  ['nose_block', 'ent', null, 'Blocked nose or sinus pain', 'sinus; nakbandh; nasal block'],
  ['rash', 'skin', null, 'Skin rash or itching', 'khujli; खुजली; chamdi; red patches; hives'],
  ['boil', 'skin', null, 'Boil or skin infection', 'phoda; फोड़ा; abscess; pus'],
  ['fungal', 'skin', null, 'Fungal skin infection', 'ringworm; dad; दाद; itching in groin'],
  ['skin_wound_diabetes', 'skin', 'wound', 'Non-healing wound', 'diabetic foot; ulcer; wound not healing'],
  ['joint_pain', 'bones', null, 'Joint pain', 'jodon ka dard; जोड़ों का दर्द; arthritis; swelling of joint'],
  ['knee_pain', 'bones', 'joint_pain', 'Knee pain', 'ghutne mein dard; घुटने में दर्द; pain while walking; knee swelling'],
  ['back_pain', 'bones', null, 'Back pain', 'kamar dard; कमर दर्द; low back pain; sciatica; neck pain'],
  ['muscle_pain', 'bones', null, 'Muscle pain', 'body ache; badan dard; बदन दर्द; cramps'],
  ['fracture', 'bones', 'accident', 'Suspected fracture', 'broken bone; cannot move limb; deformed arm; sprain'],
  ['high_sugar', 'metabolic', null, 'High blood sugar', 'diabetes; sugar badhna; शुगर; thirst; frequent urination'],
  ['weight_loss', 'metabolic', null, 'Weight loss', 'losing weight; thyroid; vajan kam hona'],
  ['allergy_swelling', 'allergy', null, 'Allergic swelling or reaction', 'swollen lips; reaction to medicine; reaction after food; hives'],
  ['medicine_effect', 'medicine', null, 'Medicine side effect', 'missed tablets; drug reaction; ran out of medicine'],
  ['weakness', 'general', null, 'General weakness', 'kamzori; कमज़ोरी; tiredness; thakan; feeling unwell'],
];

export const CONCEPTS: Concept[] = ROWS.map(([id, system, parent, label, syn]) => ({ id, system, parent, label, synonyms: syn.split(';').map(s => s.trim()).filter(Boolean) }));
export const SYSTEM_CONCEPTS: { id: string; system: System; label: string }[] = (Object.keys(SYSTEM_LABEL) as System[]).map(system => ({ id: `system.${system}`, system, label: SYSTEM_LABEL[system] }));

const BY_ID = new Map(CONCEPTS.map(c => [c.id, c]));

export const conceptText = (c: Concept): string => `${c.label}. ${c.synonyms.join(', ')}`;

export function ancestors(id: string): string[] {
  const out: string[] = []; let cur = BY_ID.get(id)?.parent ?? null;
  while (cur && !out.includes(cur)) { out.push(cur); cur = BY_ID.get(cur)?.parent ?? null; }
  return out;
}

export function descendants(id: string): string[] {
  const out: string[] = []; const stack = [id];
  while (stack.length) { const cur = stack.pop()!; for (const c of CONCEPTS) if (c.parent === cur && !out.includes(c.id)) { out.push(c.id); stack.push(c.id); } }
  return out;
}

export function systemsFor(conceptIds: readonly string[]): Set<System> {
  const s = new Set<System>();
  for (const id of conceptIds) {
    const c = BY_ID.get(id); if (!c) continue;
    s.add(c.system);
    for (const a of ancestors(id)) { const p = BY_ID.get(a); if (p) s.add(p.system); }
    for (const d of descendants(id)) { const p = BY_ID.get(d); if (p) s.add(p.system); }
  }
  return s;
}
