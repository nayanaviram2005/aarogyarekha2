# AarogyaRekha: walkthrough and build notes

AarogyaRekha is a triage assistant for outpatient desks, health camps and campus clinics. It does not diagnose and it does not decide treatment. It suggests who should be seen first, shows why, and a nurse or doctor always signs off.

Part 1 follows a doctor through a shift. Part 2 follows a facility administrator. Part 3 covers what is new in this version: speaking the complaint in 23 languages, English translation, working with poor or no internet, the desktop app and more. Part 4 describes who built what and how each feature works.

---

# Part 1. The doctor's walkthrough

## 1. Signing in

- The doctor signs in with email and password. If two-factor sign-in is required at the facility, they verify with an authenticator app before they can sign off a priority or send a referral. Anything else works without it.
- A session with no activity for 10 minutes is signed out, and a notice says why. Clinic computers are shared, so the session lives in the browser tab and closing the tab ends it.
- The account menu (top right) shows name, role and facility. It holds the language and low-data switches, the two-factor setup and sign-out.
- The banner at the top says the system is a prototype, does not diagnose, and its rules are published protocols that a clinician has not yet validated. That wording stays on every screen.

## 2. The triage desk (home)

The home screen is built around one question: what do I do next?

- **New patient** starts an intake.
- **Next patient** shows the person to open. For a doctor, patients who still need sign-off come first.
- **Queue counts** show how many are waiting, how many are in review, and a link to "Done today".
- The **queue pane** on the left lists every waiting patient, most urgent first, then by how long they have waited. Each row has a colour-and-text priority plate (Immediate, Very urgent, Urgent, Routine), the age and sex, the complaint, and badges such as "Needs sign-off", "Waiting long" and "Could be urgent · 11 still needed". The last one means more answers could raise the priority. Search and filters narrow the list, and it refreshes by itself.

## 3. Registering a patient

Everything starts from **New patient**.

- **Search first.** Typing a name or record number finds existing patients as you type.
- **Register a new patient** takes name, sex, age or date of birth, language, phone and village. If someone with the same name and age exists, the system stops and shows them, and the doctor either uses the existing person or confirms this is someone different.
- **Start from the patient's records.** Records (PDF, JPEG or PNG, up to five) can be added at the very start. Each is read on the server, and the name, age, sex and phone found are put into the form, only into fields not already filled. **Extract details and register** then registers the person in one click. If no name can be read, the form opens so it can be typed.
- **Registering also starts the visit.** The patient is put in the queue straight away, and any attached records are stored and read. If no complaint has been entered yet, they appear as "Not assessed" until the details are added.
- **Consent pop-up.** A new patient has not agreed to triage yet, so a pop-up appears with the notice to read aloud and one button, **Patient agrees**. That records spoken consent from the patient, witnessed by the person recording. A guardian, a paper form or another witness is one click away. Closing the pop-up records nothing.

## 4. The patient's page

The page follows the work in order.

- **Header:** name, reference, age and sex, the language they speak, the complaint in their own words and, for Hindi and Odia, an English machine translation clearly marked as not verified.
- **Step bar:** Check-in, Questions, Sign-off, Visit. The steps are buttons, so anything done can be reopened and changed. The recommended step carries "Next".
- **Next-step card:** one sentence saying what to do now and who does it (consent, assess, answer questions, sign off, call in, finish, refer).
- **Records on file:** what the uploaded reports say, using the lab's own printed flags (for example "Haemoglobin 9.1 g/dL, printed LOW"). Results nobody has checked are marked. This panel only repeats what the report printed. It does not judge values and does not change the priority.
- **The draft priority**, shown above the step panel.

### Check-in

- Main complaint (typed, or spoken in any of 23 languages, see Part 3), measurements (temperature, pulse, breathing rate, oxygen saturation, blood pressure), responsiveness and extra oxygen.
- More detail is folded away: visit type, symptom duration and severity, scenario fields.
- **Get the priority** saves everything and assesses.
- Documents can be added here. Each upload is checked before it is stored (see Part 3), and each is read into rows.

### The priority

- A fixed set of written rules produces one of four levels: **Immediate (red), Very urgent (orange), Urgent (yellow), Routine (green)**. The rules can only raise a priority, never lower it.
- The page shows why: which rule or score set the level, and, where answers could change it, "Could be urgent" with how many are still needed.
- The rule set is marked DRAFT. It is transcribed from published protocols and has not been clinically validated.
- **AI second opinion (optional).** If the patient agreed to outside AI help, a model reads the case with names and numbers removed and gives its own level beside the rules. It can only raise the priority. Its answer is shown beside the rules result, never instead of it.

### Questions

- The system asks danger-sign questions, ranked by how much each could change the priority. Two or three core signs are always asked. The rest are chosen from a bank of 264 questions to fit the complaint and the measurements, so a patient gets five or six questions and never more than seven.
- Each question is a Yes/No button pair. Tapping only marks the choice (it stays highlighted with a tick and can be tapped again to take it back). Nothing is saved until **Submit answers**, and then the patient is assessed again automatically.
- Answers already given can be changed from the "answered" list, followed by another assessment.
- If the patient agreed, an AI service can choose and word the questions for this patient.

### Sign-off (the doctor's decision)

- One section holds the whole decision. **Confirm priority** asks for one more click that names the doctor, and records the sign-off. **Change priority** asks for the new level, a reason from a list and an explanation of at least 10 characters.
- Making a case **less** urgent than the rules set needs a separate explicit confirmation, and the page says when a danger-sign rule set the level.
- A sign-off is recorded under the doctor's name and cannot be removed. If the assessment changed while the doctor was looking, the page says so and offers the latest one. It never signs off something the doctor did not see.
- After a sign-off, if the patient agreed to text messages and has a valid mobile number, they get **one text in their own language** (English, Hindi or Odia) with their first name and queue status. Wording differs for Routine, Urgent, Very urgent and Immediate. A later lower status sends a gentler "moved slightly down" message. Every text ends with how to stop them. The screen says whether a text was sent, and why not if it was not. A failed text never undoes the sign-off. Texts are off until TextBee is set up (its address and API key in the server settings, or in Settings, Text messages, in the desktop app). They go out from the phone that runs your TextBee app. A patient who replies STOP gets no more texts. A language other than English, Hindi or Odia gets the English text.

### Visit

- **Call in** marks the patient as being seen.
- **Complete visit** ends it as treated here, sent home, or did not wait. The patient leaves the queue and appears in "Done today".
- **Referral** (below).

## 5. Referrals

- The doctor picks the receiving facility, a priority and the reason, with the fields lined up on one row. A referral needs a signed-off priority.
- Sending needs the patient's separate consent to share their record. A summary goes to the receiving facility without the phone number or street address.
- A preview shows exactly what will be sent. Sending freezes it, so what the other facility sees is what was sent. It can be downloaded as a PDF note (Hindi and Odia text included) and as a standard FHIR record.
- The **Referrals** page lists referrals sent and received. The receiving facility accepts or responds, and every send and open is logged.

## 5a. Nurses and doctors

The triage desk and the doctor’s screen are separate.

- **Nurses** register the patient, record the complaint and measurements, answer the questions, run the triage and **sign off the first priority**. Then they send the patient to a doctor of the same facility. The list shows each doctor’s open patients by priority and suggests the doctor with the fewest urgent patients (a red patient counts for more than a green one). Doctors who are off duty cannot be chosen. A nurse can move a patient to another doctor until the patient is being seen, and can record that a patient left without waiting.
- **Doctors** have **My patients**: the patients sent to them, most urgent first, then anyone not yet assigned. They open a patient, see the signed-off priority and why, call the patient in, write the note, change the priority if the patient looks different (with a reason), finish the visit, or refer the patient to another hospital. They switch **On duty** off when they leave, so nurses are not offered them.
- **Referrals** to and from other hospitals are the doctor’s. Sending one needs a doctor. The Referrals page appears for doctors.
- **Working hours.** A doctor can set weekly hours (India time) under My patients. Nurses are only offered a doctor who has the On duty switch on and is inside those hours. With no hours set, the switch alone decides. Patients still *waiting* for a doctor who switches off, or whose hours end, go back to the shared “not assigned” list, marked as returned, and any doctor can take them or a nurse can send them to another doctor. Patients already being seen stay with their doctor. The return happens when the doctor switches off, saves hours, or the next time anyone opens the doctor list.
- **Red alerts.** A doctor sees a red banner on every screen when a red priority patient is waiting and is either sent to them or not assigned to anyone, including a red draft a nurse has not yet signed off. It names the patient and where they are, has an Open button, adds the count to the tab title and plays a short sound (a Sound tick box turns it off and is remembered). It does not sound for patients already waiting when the page is opened. It goes away once the patient is being seen.
- **Where a facility has no doctor** the old behaviour stays: the nurse calls the patient in, finishes the visit and sends referrals. The same applies to sign-off where there is no nurse: a doctor can sign off.
- **Rules held in the database:** only a nurse gives the first sign-off (a doctor can change it), only a doctor calls in, finishes or refers (unless the facility has none), a patient handed to one doctor cannot be called in by another, and every hand-over is in the audit trail.

## 6. Reports

- Reports are read twice. A local reader takes the text layer of a PDF, or reads a photo, on the server. If the patient agreed to outside AI, a vision model also reads the image, and the two reads are compared per row ("Two readers agree", "Readers differ").
- Every row is a transcription: the printed value, the printed range and the printed flag. A doctor confirms or corrects each row, and the system records who confirmed it. Unconfirmed rows are marked, and the AI second opinion only receives confirmed ones.

## 7. Background (folded away)

- **History:** reported conditions, medicines and allergies, with a doctor able to confirm each.
- **Trends:** measurements over time for chronic check-ins.
- **Follow-ups and reminders:** plan a next visit and schedule a reminder. Reminders need their own consent. The text says only the facility and the date. In this build reminders go through a test sender, so nothing is really sent.
- **Notes:** reviewer notes on the case.
- **Scenario checklist** for the type of visit.
- **Reports read and timeline:** the full list of rows read, the story so far, and everything recorded in order.

## 8. Other screens

- **Scenarios:** boards for campus fever, maternal follow-up, chronic check-in, occupational and others, each with its own waiting list.
- **Camp registration:** register and queue many people in one sitting, one row each, with consent per row. Each row remembers what already succeeded, so retrying never registers anyone twice.
- **Offline notes:** short notes kept on the computer when the connection drops, to be entered later.
- **Emergency access:** if the doctor needs a patient outside their facility, they give a reason, get a short time-limited access, and an administrator reviews it afterwards.
- **Settings:** account, two-factor sign-in, language, and the data-use notice.

## 9. What the doctor can rely on

- A sign-off is theirs. Nothing is sent or decided without a named person.
- Every patient record opened is logged before it is shown. If the log cannot be written, the record is not shown.
- Without consent, nothing is saved, read by AI, sent or texted. Consent is checked on the server, not just on screen.
- The system never gives a diagnosis or treatment advice. Text that would is blocked before it reaches the screen.

---

# Part 2. The facility administrator's walkthrough

A facility administrator manages people, activity and audit at their facilities. They are not a clinical role, so they cannot open patient records. The Administration page shows counts and activity with no patient names.

## 1. Administration page

- **Analytics:** counts and timings for the facility. Encounters, how many were assessed and reviewed, a breakdown by scenario and by priority, median and 90th-percentile time to assessment and to review, how often reviewers approved or changed the rules' priority (and how often they lowered it below the rules), and how many people marked the AI help helpful. The figures contain no names and no patient identifiers.
- **Unusual access:** a list of activity worth a second look over the last 24 hours, 3 days or 7 days: many different records opened, repeated refusals, failed sign-ins, night-time reading, and emergency access. The page warns that the thresholds are placeholders to be set by the facility's information-security lead.
- **Audit log check:** every audit entry carries a fingerprint that includes the one before it. **Check now** walks the chain and says "Audit log intact" with the number checked, or shows exactly which entries no longer match.
- **Emergency access:** each emergency grant is listed with who took it, why, and until when. The administrator marks each as reviewed.

## 2. People and roles

- Add an existing account by email, change someone's role, or remove them.
- A person has one active role per facility. Roles are health worker, nurse, doctor, medical officer and facility administrator.
- The administrator cannot change their own role. Making someone an administrator is done by a platform administrator, not by another administrator.
- Every change is recorded in the audit log.

## 3. Their own account

The same account menu and two-factor setup as everyone else.

---

# Part 3. What is new in this version

This part covers everything added after the first walkthrough. It is written for someone who will demonstrate or run the system, so each feature says what it does, what to click, what it needs, and what leaves the computer.

## 1. Speaking the complaint, in 23 Indian languages

**Where.** On the intake screen, once a patient is chosen or registered, a **Speak the complaint** button with a microphone icon sits under the complaint box.

**How it works.**

1. Choose the **spoken language**. The list has **Detect automatically**, English, Hindi, Odia and 20 more: Assamese, Bengali, Bodo, Dogri, Gujarati, Kannada, Kashmiri, Konkani, Maithili, Malayalam, Manipuri, Marathi, Nepali, Punjabi, Sanskrit, Santali, Sindhi, Tamil, Telugu and Urdu. It starts on the patient's own language.
2. Press the button and speak. A live level meter moves with the real microphone signal, so the nurse can see the microphone is hearing the patient. A red dot and a timer show the time used. A recording stops by itself at 29 seconds, because the speech service accepts under 30.
3. Press **Stop and convert**. The words appear in the complaint box. The nurse reads them, corrects them if needed, and carries on. Nothing is saved until **Get the priority**.

**What it needs.**

- The patient's agreement to an outside AI service hearing their voice. If it is missing, the consent pop-up opens, and once consent is recorded the same recording is sent again by itself.
- A speech service. The server uses Sarvam (`saaras:v4`), which is built for Indian languages. In the desktop app the choice is in Settings.

**What is kept.** The recording is not kept. The text is a machine transcript and is labelled as unchecked. The audit trail records the size of the recording, the service and the model, never the words.

**If it fails.** The screen says so in plain words and the nurse types instead. Nothing else is blocked.

**Other voice features on the patient's page.** *Symptom by voice* records a symptom, shows an editable draft and saves only what the nurse confirms. *Ask by voice* reads each danger-sign question aloud and listens for a yes or no, in English, Hindi or Odia.

## 2. English translation of what was said

- When the spoken language is not English, a read-only box shows **English translation, machine-made and not checked** straight after the transcript, so a nurse who does not read the language can follow.
- For **Hindi and Odia** the English version is also saved with the visit when it is submitted, and the visit's language switches to the language that was heard. The reviewer then sees the English beside the original, as before.
- The translation service is Sarvam's translation model (`sarvam-translate:v1`), which covers 22 Indian languages. For the other languages the preview is shown but only the original text is saved.
- **Names and numbers never go out.** Before translation the patient's name, record number and phone number are replaced by placeholders and put back afterwards. A second check blocks the call if anything personal would still leave. If the translation loses a placeholder or states a diagnosis, it is thrown away and only the original is shown.
- If translation is not available the transcript still arrives, just without the English box.

## 3. Reading photos of reports

- A photo or JPEG/PNG added at the very start of intake, or attached to a visit, is read by the outside image reader (Gemini vision) and compared with the server's own reading.
- PDFs are never sent to the outside reader. They are read on the server.
- **Patient agreement for photos is now a setting.** By default the system asks for the patient's agreement before a photo is sent. The server setting `AI_READER_CONSENT=skip` removes that step. Names and numbers on a photo cannot be removed, so the facility's patient notice should say that photos are read by an outside service if the step is skipped. Photo reads without a consent record appear in the audit trail only, not in the outside-AI usage ledger.

## 4. Triage questions, rule set 0.3.0

- The question bank grew from 90 to **264 questions** across **24 body systems**, each with Hindi and Odia wording.
- A patient now gets **five or six questions, never more than seven**, instead of about twelve. Two or three are always asked: responsiveness, one breathing question, and, for a child or a pregnant woman, a danger sign about feeding or bleeding. The rest fit the complaint and the measurements. A body system the complaint does not mention gets at most one question, so a plain fever does not trigger a long list.
- If an AI helps choose, it can only pick from a short list of about 25 questions that the rules already selected.
- The seven is the total for the visit, counted across rounds. Answers already given use up the limit, and questions still open stay on the list instead of being swapped for new ones when the patient is assessed again. Words that only look like blood, such as bloodshot eyes or blood sugar, no longer bring up bleeding questions.
- The assessment waits at most 10 seconds for the AI (`AI_OPINION_WAIT_MS`; 60 seconds when the triage model is local, because a cold local model needs about 25 seconds). If the AI is slower, the rules answer alone and the screen says the AI was unavailable. The answers you chose stay on screen, locked, while the patient is assessed again.
- The new questions and their priorities were written locally. **A clinician has not reviewed them and a native speaker has not reviewed the Hindi and Odia wording.** The rule set stays marked DRAFT.

## 5. Working with poor or no internet

There are two separate ideas, and it helps to keep them apart.

**The web app, on a weak connection**

- The page can be installed on a phone or computer like an app, and the page shell is kept on the device so it opens even when the connection has dropped.
- **Offline notes** keep short notes on the device, encrypted, for 24 hours, and send them when the nurse presses Send.
- Triage itself needs the server. The web app cannot assess a patient without a connection.
- **Low-data mode** makes photo uploads smaller and refreshes less often.

**The desktop app, with no internet at all**

- A Windows program (an installer of about 179 MB) that carries its own private database and server. Everything works with the network cable out: registering, consent, the 264-question triage, the draft priority, sign-off, the queue, referral PDF notes and FHIR files, camp registration.
- All data stays on that computer. The database listens only on that computer, files are encrypted on disk, and keys are kept in the Windows secure store.
- The installer is not yet signed with a certificate, so Windows shows "Windows protected your PC" on first run. Choose **More info**, then **Run anyway**.

**Choosing AI for each job (desktop Settings → AI).** Four jobs each have an **Off / On this computer / Outside service** switch: reading report photos, triage questions, translation, and speech to text. Speech to text has no on-this-computer option.

- *On this computer* uses a model run by Ollama on the same machine, so nothing leaves it and no internet is needed after the one-time download. The screen shows memory, the model server's address, installed models, a download box with progress, and an import-from-folder option for computers that never go online. Suggested starting points are `qwen2.5vl:7b` for report photos and `qwen2.5:7b` for triage questions (`qwen2.5:3b` on computers with under 15 GB of memory). These suggestions are not checked for medical accuracy.
- *Outside service* shows a service list (Gemini, Claude, OpenAI, OpenRouter, and Sarvam for speech and translation), a model name that fills itself in, and a key box. Keys are stored encrypted and never shown again. Every job has a **Test** button with a plain result.
- A job set to Off simply does not run, and the rest of the app carries on.

**Other desktop features**

- **Backup and restore.** A backup is a folder with the database, the uploaded files and the keys, which are locked with a passphrase. It can be restored on another computer. Restoring asks for confirmation and signs everyone out.
- **Clinic network mode.** Off by default. When turned on, tablets and other computers on the same Wi-Fi or cable network can use the app in a browser, over an encrypted connection (port 8443 unless changed), while the host computer stays on. Everyone signs in with their own account.
- **Sample data.** An administrator can load three sample staff accounts and five sample patients for training. They are clearly named as samples.
- **First-run setup** creates the facility and its first administrator. After that, settings changes restart the local server and say so.
- **Sharing the installer.** Only the installer and its checksum file are shared. The desktop source code is not published.

## 5a. Outbreak watch

Open **Outbreak watch** in the top bar. It groups the last 7, 14, 21 or 30 days of complaints into six illness groups (diarrhoea and vomiting, jaundice, fever with rash, fever with cough or breathlessness, fever with body ache or headache, red or sticky eyes) by village, and flags a group at **Watch** (3 cases), **Cluster** (5) or **Possible outbreak** (8). Each card shows cases per day, age bands, other villages with the same signal, the illnesses it could be and suggested steps. It names no patient and does not diagnose. The levels are working defaults, not checked against real surveillance data, so the district surveillance officer decides what counts as an outbreak. **Test with 50 sample cases** runs the detector on made-up complaints and shows every expected and actual result.

## 5b. Questions: why they are asked, and optional AI help

- Each open question can show **Why asked** and the **triage rule** behind it, with its source.
- Rule sets 1.0.0 and 1.1.0 are built in, each with Hindi and Odia wording that no native speaker has reviewed.
- With `TRIAGE_CLASSIFIER=embedding` the questions are chosen by matching the complaint to the approved list; the screen says which method was used.
- With `TRIAGE_ANCHORED_QUESTION=on` one extra question is worded for this patient but stays tied to an approved rule, and a Hindi or Odia version is machine translated and labelled as such.
- With `TRIAGE_AI_CHECKS=on`, when no stored question fits well, up to four questions are written by the AI. Each says it was not reviewed by a clinician and counts at the level the AI gave. A yes can raise a priority, never lower it.
- With `SARVAM_API_KEY` set, **Hear again** reads the question aloud through the server. Only the question text is sent, and text that looks like a phone number, email or name is refused. Without the key the browser voice is used.

## 6. Smaller additions

- **CSV download** of the administrator's activity figures.
- **Sign out of other devices** from Settings.
- **Doctor notes after sign-off.** A doctor can add a note once a priority has been signed off.
- **Screens tidied.** Banner buttons no longer touch, wide tables scroll inside their panel, the visit-step bar no longer cuts off words, the top bar stays on one line, and forms keep labels next to their own boxes. A desktop fault where the clinic-network port showed "null" is fixed.

## 7. Settings an operator needs

| Setting | What it does |
|---|---|
| `AI_STT_PROVIDER=sarvam`, `SARVAM_API_KEY` | Turns on speech to text through Sarvam. `SARVAM_MODEL` defaults to `saaras:v4`. |
| `AI_TRANSLATE_PROVIDER=sarvam` | Uses Sarvam for translation to English. Leave `AI_TRANSLATE_MODEL` empty. |
| `AI_VISION_PROVIDER`, `AI_VISION_*` | Chooses the outside image reader for photos. |
| `AI_READER_CONSENT=required` or `skip` | Asks, or does not ask, for the patient's agreement before a photo is read. |
| `AI_FALLBACK_PROVIDER` and its key and model | A backup for triage and translation only. Speech to text never falls back. `none` turns a fallback off. |
| `LOCAL_AI_URL`, `AI_TRIAGE_PROVIDER=local` with `AI_TRIAGE_MODEL=qwen2.5:7b`, `AI_VISION_PROVIDER=local` with `AI_VISION_MODEL=qwen2.5vl:7b` | Local models through Ollama on the same computer: no key, nothing leaves it. Use `qwen2.5:7b` for triage and `qwen2.5vl:7b` for reading report photos (only it can see images). A local model falls back to an outside service only when Ollama cannot be reached, and not at all when the fallback is `none`. |
| `TRIAGE_RULESET_NAME`, `TRIAGE_RULESET_VERSION` | Chooses the rule set (0.3.0, 1.0.0 or 1.1.0). |
| `TRIAGE_CLASSIFIER`, `TRIAGE_ANCHORED_QUESTION`, `TRIAGE_AI_CHECKS`, `TRIAGE_AI_CHECKS_BELOW` | Optional question matching and AI-written questions, all off by default. |
| `SARVAM_TTS_MODEL`, `SARVAM_TTS_SPEAKER`, `GOOGLE_TRANSLATE_API_KEY` | Optional spoken questions and Google Translate. |
| `SMS_POLL_RECEIVED` | Reads STOP replies from TextBee by polling. Off by default. |

In the desktop app all of these are set in Settings and no file editing is needed.

## 8. A five-minute tour of the new features

1. Sign in and choose **New patient**. Register someone and set the spoken language to Odia or another language.
2. Press **Speak the complaint**. Say a sentence and watch the level meter move. Press **Stop and convert**. Read the transcript and the English box.
3. Add a lab-report photo at the top of intake and watch it being read.
4. Press **Get the priority** and note that only five or six danger-sign questions follow. Try **Ask by voice** on the patient's page.
5. Open the desktop app. In **Settings → AI**, switch a job between Off, On this computer and Outside service, and press **Test**.
6. Pull the network cable. Register and assess another patient. Open **Settings** and make a backup.
7. Turn on **Clinic network** and open the shown address from a tablet on the same Wi-Fi.

---

# Part 4. Who built what

## A. Security

A started with a threat model that listed who might want the data, what they could reach and how each case would be stopped, and then built each control against it.

- **Sign-in.** A built the token verifier. It remembers a good check for five seconds, shares identical checks that arrive together, retries once on a hiccup, and lets a token proven in the last two minutes keep working through a short outage of the sign-in service, so the clinic does not see "sign in again" when the service is only busy. A bad session is refused, and each failed sign-in is audited.
- **Two-factor.** A added a gate on the two actions that change a patient's fate, signing off a priority and sending a referral. When the deployment requires it, those calls need a verified second factor and a refusal is logged.
- **Idle lock and sessions.** A made sessions live in the browser tab and sign out after a period of inactivity.
- **Consent as a gate.** A wrote the consent check on the server. Without active consent for triage, no encounter, symptom, measurement, answer, assessment or upload is accepted, and separate consents guard outside AI, referral sharing, reminders and text messages.
- **Audit.** A made the audit log fail closed: a record is shown only after its audit entry is written. Entries hold ids and codes only, never names, numbers or free text. Each entry is chained to the one before, so an edit is detectable. The facility administrator's chain check and the live verification script both use this.
- **Upload safety.** Every uploaded file is checked in memory before anything is stored. A sniffs the real type rather than trusting the label, strips metadata (such as GPS) from photos, limits size and pixel count, and walks every object in a PDF with a real parser to find scripts, attachments, launch actions and forms that submit. Plain web links in a lab report are removed rather than the whole report refused. PDFs are only ever served as downloads, and stored with a policy that forbids any content from running.
- **Keeping personal details away from AI.** A built the redaction step. Names, phone numbers and identifiers are removed before text goes to an outside service, and a second check blocks the call if anything personal would still go out. Every outside call is logged (size only, never the text). Report images, which cannot be redacted, need the patient's separate consent.
- **Guarding the AI's answers.** Replies are untrusted. They must be small JSON, every phrase is checked by a filter that blocks diagnosis or treatment wording, and a model can only raise a priority.
- **Access budget.** A limited how many different patients one person can open in an hour. Past the limit, access is paused and an audit entry is written once, even with a valid login.
- **Headers and page policy.** The API sends strict headers (no content, no framing, no referrer, HSTS) and the built pages carry a content policy that allows scripts only from this site and connections only to this site, the API and the database service.
- **Rate limits.** Costly and sensitive routes have their own lower limits.
- **Break-glass.** A built emergency access. It needs a reason, expires quickly, is logged and flagged, and is reviewed by an administrator.
- **Text-message webhook.** A made the STOP handler verify TextBee's signature (HMAC-SHA256 of the exact body) in constant time and refuse anything unsigned without saying why.
- **Retention and erasure.** A wrote the rules for how long documents and records are kept and how a person's data is erased.

## B. Database

B designed the Postgres schema on Supabase and treated the database as the last line of defence, so a mistake in the application cannot leak data.

- **Schema.** 37 tables covering facilities, memberships, patients, identifiers, consents, encounters, symptoms, measurements, assessments and signals, queue items, reviews, reviewer notes, referrals, documents, extractions and rows, history, follow-ups and reminders, external AI runs, audit events and the text-message log.
- **Row-level security** is on every table. Access depends on who the caller is and which facility they belong to. A table with security on and no policy is limited to the system itself.
- **Functions that do the sensitive work.** Recording a review, sending a referral, calling a patient in, completing a visit, changing a member's role and ending text consents are database functions. They run with a fixed search path, take the acting person explicitly, and only the service role can run them. Each checks role, sign-off and consent itself, and each is atomic, so a sign-off and its queue update either both happen or neither does.
- **Audit chain** is enforced by triggers, not by the app.
- **Storage.** The documents bucket is private, size-limited, and only accepts an upload whose database row already exists.
- **Realtime** publishes only the queue.
- **Migrations.** B wrote 19 migrations (foundation, identity and consent, clinical intake, triage, referral and follow-up, audit, access functions, security policies, storage, erasure, guardrails, review, referral sending, notes, member roles, second-read columns, visit flow, status texts), each safe to run twice.
- **Tests.** B ran every migration against an in-process Postgres in the tests, so the real schema and policies are exercised.
- **Live checks.** B wrote the verification script that checks the real database: table count, security on every table, no access for anonymous users, every sensitive function pinned and restricted, the private bucket, and the audit triggers.
- **Text-message log** records who, when, level and result, with no phone number and no message text.

## C. Full-stack developer 1: the engine and the server

C built the triage engine, the API and everything that happens to data on the way in and out.

- **Triage engine.** A deterministic function turns age, measurements, danger-sign answers and context into one of four levels. Layers are danger-sign rules, scores and pregnancy blood-pressure rules, and an optional AI hint, and the result is the highest of them. It records which rule won so the screen can explain. A larger rule set adds 50 flags from a GP triage chart, shown only where approved.
- **Rule sets** are versioned and approved before use. The live one is marked DRAFT.
- **Questions.** C wrote the relevance step: core signs are always asked, the rest are chosen from the symptoms (by AI when allowed, by keywords otherwise), and measurements count first. In rule set 0.3.0 the bank holds 264 questions in 24 body systems, and the total is five or six, never more than seven.
- **Intake routes.** Register, consent, start an encounter, add symptoms and measurements, save inputs, submit and assess. Every write runs as the signed-in user, so row security decides. Errors are in plain words and never repeat what was submitted.
- **Duplicate check** stops a second record for the same name and age.
- **Assessment storage.** Each assessment is saved with its signals and the queue entry.
- **Reviews.** The route calls the database function, and a lower-than-rules decision needs explicit confirmation.
- **Referrals.** Drafts, sending, the PDF note with Hindi and Odia text, the FHIR bundle and the receiving facility's response.
- **Follow-ups and reminders**, with a test sender.
- **Queue flow.** Call in, complete visit, "Done today".
- **Status texts.** Fixed message templates in three languages, one message per sign-off, never the same status twice, a gentler message when moved down, consent and number checks, and a log that holds no number or text.
- **AI layer.** One provider layer for Gemini, Claude, OpenAI and OpenRouter, plus Sarvam for speech and translation and a local model server for the desktop app, with separate keys per task, a retry when the service is busy, and a fallback model or provider. It covers translation, speech-to-text, the priority second opinion and the report image reader.
- **Reports.** The local reader (PDF text layer, Tesseract for photos) feeds a parser that turns lines into test rows. A second reader compares row by row.
- **Records as the way in.** C built the reader that finds the name, age, sex, date of birth and phone in a record (it copes with several lab layouts) and the summary of what the records say.
- **Background jobs** read slow photos without holding the request.

## D. Full-stack developer 2: the screens

D built what the doctor and the administrator see, and kept to one rule: the screen follows the work.

- **Design language.** A hospital-utilitarian look with one sans-serif family, colour reserved for priority and state, and no gradients or shadows. The app name is always "AarogyaRekha".
- **Priority plates** pair colour with text so nobody depends on colour alone.
- **Shell and panes.** Three panes on a wide screen (queue, patient, context) and a tab bar on a narrow one, with a global **Switch patient** (Ctrl+K).
- **Triage desk and queue** with search, filters, badges and live refresh.
- **Intake.** Search as you type, register with duplicate handling, the records box with **Extract details and register**, and the visit starting as soon as a patient is registered. The consent pop-up is its own component, closed with Escape or Close.
- **The patient page.** The step bar, the next-step card, and the one section for sign-off with confirm and change together. Questions use tap-to-mark Yes/No with a tick, and answers submit together.
- **Documents and reports.** Upload with picture-quality warnings, the rows with both reads side by side, per-row confirmation, and the Records-on-file panel.
- **Referral screens** with the fields on one level, the preview, and the sent referral.
- **Administration screens.** Analytics, unusual access, the audit chain badge, emergency-access review and people and roles.
- **Language.** Interface text in English with Hindi and Odia, and a low-data mode.
- **Offline notes** kept on the computer.
- **Camp registration** with resumable rows.
- **Demo mode.** A development-only demo with invented data and no login, so the screens can be shown without a database. It never reads files and never invents a patient from one.
- **Tests.** D wrote the component tests and automated accessibility checks that run with them (508 plus), so a missing label or bad contrast fails the build.
- **Build.** The production build carries the page policy and leaves out the demo module.

## What the team verified together

- A and B ran the live checks against the real database. C and D ran all the tests (1,300+ on the server, 500+ in the browser).
- The live AI run used invented patient data only.

## What is still not done

- A clinician has not reviewed the rules, the known gaps or the rule-set versions.
- A native Hindi and Odia speaker has not reviewed the translated wording, including the text-message templates.
- Text messages are off until TextBee is set up. They leave from an ordinary phone SIM, so your carrier's SMS limits apply, a phone that is off or has no signal sends nothing, and in India bulk or automated texts may need the sender and templates registered. "Sent" means TextBee accepted the message, not that it was delivered.
- Speech to text with Sarvam has been tried on first real recordings and worked. Translation with Sarvam has been tested with stand-ins only and still needs a try with a real key. Neither has had a long run with real Hindi and Odia speakers.
- The desktop installer is unsigned and has not been installed on a second computer with the internet off.
- Local AI models have not been tried with real reports, so Hindi and Odia quality is unknown.
- The new questions and their Hindi and Odia wording need clinician and native-speaker review. This includes the 244 questions in rule sets 1.0.0 and 1.1.0, the AI-written questions, and the SNOMED codes on referral documents.
- The outbreak levels have not been checked against real surveillance data.
- Conversion of records to and from existing hospital systems and the national ABHA health-record format is planned but not built.
- Reading photos with Tesseract has not been tried on a real photo.
- The new intake flow has not been tried end to end against the real server.
- Screen-reader and colour-contrast checks need a person in a real browser.
