export type StepKey = 'checkin' | 'questions' | 'signoff' | 'visit';
export type StepState = 'done' | 'current' | 'todo';
export type NextAction = 'consent' | 'assess' | 'answer' | 'signoff' | 'wait_signoff' | 'call_in' | 'complete' | 'hand_off' | 'with_doctor' | 'finished';

export interface JourneyInput {
  consent: boolean | null;
  status: string;
  hasAssessment: boolean;
  recorded: boolean;
  openQuestions: number;
  signedOff: boolean;
  queueStatus: string | null;
  canReview: boolean;
  handsOff?: boolean;
  handedToName?: string | null;
}
export interface JourneyStep { key: StepKey; label: string; state: StepState; note: string }
export interface Journey { steps: JourneyStep[]; next: NextAction; title: string; detail: string; owner: 'anyone' | 'nurse_or_doctor'; recommended: StepKey | null }

export const stepOf = (n: NextAction): StepKey => (n === 'consent' || n === 'assess' ? 'checkin' : n === 'answer' ? 'questions' : n === 'signoff' || n === 'wait_signoff' ? 'signoff' : 'visit');

export const STEP_LABEL: Record<StepKey, string> = { checkin: 'Check-in', questions: 'Questions', signoff: 'Sign-off', visit: 'Visit' };

export function journey(i: JourneyInput): Journey {
  const finished = i.status === 'closed' || i.status === 'referred';
  const noConsent = i.consent === false;

  let next: NextAction; let title: string; let detail: string; let owner: Journey['owner'] = 'anyone';
  if (finished) { next = 'finished'; title = i.status === 'referred' ? 'Referred' : 'Visit completed'; detail = 'This patient has left the queue.'; }
  else if (noConsent) { next = 'consent'; title = 'Record the patient\'s consent'; detail = 'Read the notice to the patient first. Nothing can be saved or assessed before this.'; }
  else if (!i.hasAssessment) { next = 'assess'; title = i.recorded ? 'Get the draft priority' : 'Add what the patient says or a measurement, then assess'; detail = 'The system sets a draft priority in a few seconds. A nurse or doctor confirms it.'; }
  else if (i.openQuestions > 0) { next = 'answer'; title = `Answer ${i.openQuestions} question${i.openQuestions === 1 ? '' : 's'}`; detail = 'Only questions that fit this patient. Choose an answer for each, then submit them together.'; }
  else if (!i.signedOff) {
    if (i.canReview) { next = 'signoff'; title = 'Review and sign off the priority'; detail = 'Confirm the draft, or change it with a reason.'; owner = 'nurse_or_doctor'; }
    else { next = 'wait_signoff'; title = 'Waiting for a nurse or doctor to sign off'; detail = 'The draft priority is set and the patient is in the queue. Nothing more is needed from you.'; owner = 'nurse_or_doctor'; }
  }
  else if (i.handsOff) {
    if (i.queueStatus === 'in_review') { next = 'with_doctor'; title = `With ${i.handedToName ?? 'a doctor'}`; detail = 'The doctor is seeing this patient. Nothing more is needed from you.'; }
    else if (i.handedToName) { next = 'with_doctor'; title = `Waiting for ${i.handedToName}`; detail = 'The patient is in that doctor\'s queue, in the order of priority. You can move the patient to another doctor if needed.'; }
    else { next = 'hand_off'; title = 'Send the patient to a doctor'; detail = 'The priority is signed off. Choose a doctor. The one with the fewest urgent patients is suggested.'; }
  }
  else if (i.queueStatus === 'in_review') { next = 'complete'; title = 'Finish the visit'; detail = 'Choose how the visit ended, or send a referral.'; }
  else { next = 'call_in'; title = 'Call the patient in'; detail = 'The priority is signed off. Call the patient in when they are next.'; }

  const checkinDone = !noConsent && i.hasAssessment;
  const qDone = i.hasAssessment && i.openQuestions === 0;
  const keys: StepKey[] = ['checkin', 'questions', 'signoff', 'visit'];
  const recommended = finished ? null : stepOf(next);
  const done = (k: StepKey): boolean => finished || (k === 'checkin' ? checkinDone : k === 'questions' ? qDone : k === 'signoff' ? i.signedOff : false);
  const notes: Record<StepKey, string> = {
    checkin: noConsent ? 'Consent needed' : i.hasAssessment ? 'Recorded' : 'Add details',
    questions: !i.hasAssessment ? '' : i.openQuestions > 0 ? `${i.openQuestions} open` : 'Answered',
    signoff: i.signedOff ? 'Signed' : i.hasAssessment ? 'Needed' : '',
    visit: i.handsOff && !finished ? (i.queueStatus === 'in_review' ? 'Seeing patient' : i.handedToName ? 'Waiting for doctor' : i.signedOff ? 'Choose a doctor' : '') : finished ? (i.status === 'referred' ? 'Referred' : 'Completed') : i.queueStatus === 'in_review' ? 'In review' : i.signedOff ? 'Waiting' : '',
  };
  const steps = keys.map((k): JourneyStep => ({ key: k, label: k === 'visit' && i.handsOff ? 'Doctor' : STEP_LABEL[k], note: notes[k], state: k === recommended ? 'current' : done(k) ? 'done' : 'todo' }));
  return { steps, next, title, detail, owner, recommended };
}
