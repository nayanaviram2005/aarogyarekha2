# AarogyaRekha: what is built and what is left

Both apps share the same triage engine, rules, audit chain, consent gates and review flow. What differs is where each one is strongest.

| | Web app | Desktop app |
|---|---|---|
| Strength | Many facilities, many people, one hosted system, nothing to install | Works with no internet, data stays on the computer, local AI |
| Who it is for | District or state level: platform administrators, referral networks, reporting | A single clinic, camp or ward with poor or no connectivity |

Status marks: `[x]` done, `[~]` built, needs something from you, `[ ]` not done, `[hold]` on hold by decision.

## Built in both apps

- [x] Rule-based triage, 264-question bank (rule set 0.3.0), five or six questions chosen per complaint, nurse or doctor sign-off, audit chain, consent gates.
- [x] Records: PDFs read on the server, photos read by the outside AI reader, rows compared, results shown to the nurse.
- [x] Voice in the intake complaint box: mic icon, live level meter from the real microphone, spoken-language dropdown with all 23 Sarvam languages plus automatic detection, 29-second limit.
- [x] English translation of what was said (Sarvam translate, 22 languages), also used to translate saved Hindi and Odia complaints; names and numbers are removed before sending.
- [x] Reporting with CSV download, referrals with receiving-facility capacity, doctor notes after sign-off.
- [x] Outbreak watch: complaints grouped into illness groups by village, levels watch, cluster and possible outbreak, age and sex splits, and a 50-case sample test of the detector. The levels are working defaults that no surveillance officer has checked.
- [x] Question choice that reads the complaint in English, Hindi and Odia (negation, nearby body systems), rule sets 1.0.0 and 1.1.0, per-rule age limits and topics, and a reason and rule shown with each open question.
- [x] Optional, off by default: embedding-based question matching, one AI-worded question tied to an approved rule, up to four AI-written questions when no rule fits, spoken questions through Sarvam, Google Translate for questions, and a poll for STOP replies from TextBee. Everything the AI writes is marked as not reviewed by a clinician.
- [x] FHIR: lab results with LOINC codes and SNOMED codes on referral and consultation documents. The SNOMED mapping is not clinician-reviewed and its licence is unconfirmed.
- [x] Clean-up pass: unused code and one-off check scripts removed, stale AI_MODE setting removed from the desktop app, dependency audit clean.

## Web only

- [x] Installable web app, sign out of other devices, offline notes queue.
- [x] Option to skip the patient agreement step for the photo reader (AI_READER_CONSENT=skip). Local `.env` has it on.
- [~] Render settings you own: AI_STT_PROVIDER=sarvam, AI_TRANSLATE_PROVIDER=sarvam, SARVAM_API_KEY, AI_READER_CONSENT=skip if wanted. After a deploy, restart or redeploy the Render service.
- [~] OpenRouter fallback for triage and translate: provider is set, needs OPENROUTER_API_KEY and OPENROUTER_MODEL. Speech never falls back.
- [~] SMS reminders and status messages: built, real delivery needs your provider account.
- [~] Security: backups and alerts are Supabase and hosting settings you control.
- [ ] Hindi and Odia text for the 244 questions in rule sets 1.0.0 and 1.1.0: in the app, but no native speaker has reviewed it.
- [ ] Import from the desktop app: needs a clinical and data-protection decision first.

## Desktop only

- [x] Private local database, backup and restore, sample data, encrypted clinic network mode, per-job AI choice (off, local model, outside service) with Test buttons, Ollama start and model download.
- [x] Sarvam can be chosen for speech to text and for translation in Settings.
- [x] Installer (about 180 MB) with SHA-256 file. Source is never committed; only the installer is shared.
- [ ] Start with Windows and a tray icon.
- [ ] Update check (needs a place to publish installers).
- [ ] Sending a camp's visits to the web app (same decision as above).

## Planned next

- [ ] Nurse and doctor screens (built 2026-11-05, to check with real staff): nurse signs off and sends the patient to a doctor, doctors get My patients, on-duty switch, referrals for doctors. The migration 20261105000200_doctor_handoff.sql must be applied to Supabase. Also built 2026-11-05: weekly working hours with automatic return of waiting patients to the shared list, and in-app red alerts for doctors (migration 20261105000300_doctor_schedule.sql). Still to do: a doctor-to-doctor transfer inside a visit, alerts that reach a doctor outside the app (text message or push), overnight shifts in the hours.

- [ ] FHIR mapper-convertor (done 2026-11-04: declarative mappings with loss report, CSV source, direct read-only pulls from PostgreSQL, MySQL and SQL Server, ABDM consultation documents with a structural check, patient import with duplicate skipping, and the Move records in screen in both apps; still to do: running the official NRCeS validator (HL7 validator plus the IG package), ABDM M1 to M3 built against the ABDM-wrapper mock gateway because the sandbox application was rejected) for Indian hospital systems (SQL and other legacy sources to and from ABDM-profile FHIR bundles), built to work with ABHA and ABDM rather than around them. Design notes are in the chat reply of 2026-10-25; phases: ABDM-valid export of our own records, SQL adapter with declarative mappings and a loss report, import path, then ABDM M1 to M3 in the sandbox.

## Needs people or things I cannot supply

1. Try Sarvam speech and translation with the real key on real Hindi and Odia clips, and tell me any error line from the backend log (it now shows the refusal reason).
2. Set the Render values above and redeploy.
3. Code-signing certificate for the installer (Windows warns until it is signed).
4. [hold] A second Windows PC for an offline install test.
5. [hold] Ollama and a local model test, including Hindi and Odia quality.
6. [hold] A clinician review of the triage questions and a native-speaker review of the Hindi and Odia wording.
7. Update the patient notice so it names Sarvam (speech, translation) and Gemini (photos), and says photos are read without a separate agreement if you keep the skip setting on.

## Risks to keep in view

- Triage rules and questions are not clinically validated. The apps say so on every screen and must stay labelled as a hackathon prototype with synthetic data.
- Machine transcripts and translations are drafts. The nurse reads and corrects them.
- Shared question files exist in both apps; they can drift until they share a package. The web app now carries the same outbreak, question and speech code as the desktop app, except what only makes sense on one computer (local sign-in, backup, clinic network, device pairing).
