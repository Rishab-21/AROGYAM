# Arogyam professional appointments and video setup

Arogyam now has role-gated clinician verification, a verified professional directory ranked by ratings, appointment requests and counter-proposals, appointment-specific video access, and private certificate storage. Existing personal appointment reminders remain separate from professional bookings.

## Supabase setup

1. The role, verification, appointment, availability, rating, and rescheduling migrations through `20261204000000_reviews_and_rescheduling.sql` have been applied to the dedicated Arogyam project (`arogyam-prod`). For a fresh environment, apply the migrations in order.
2. Bootstrap the first app administrator directly in the Supabase SQL editor, using the administrator's auth user UUID:

   ```sql
   insert into public.user_roles(user_id, role)
   values ('ADMIN-AUTH-USER-UUID', 'admin')
   on conflict (user_id) do update set role = 'admin';
   ```

   Never expose admin role assignment in public signup or client-side UI.
3. An administrator reviews a registration certificate in the Care tab. Approval assigns the doctor/nurse role and publishes the profile; rejection leaves that account as a patient. Only verified professionals appear in the directory.
4. The public Jitsi demo link does not require an Edge Function or secret. The previous JaaS `appointment-video-token` function is unused by the current Care join buttons.

## Free video meeting setup

Confirmed video appointments use an appointment-specific Jitsi Meet link, derived from the appointment ID, so both participants get the same room without API credentials. Selecting **Join** opens the meeting in the browser or Jitsi client; **Copy meeting link** lets the patient and clinician share the invite. Jitsi's IFrame API supports room-specific links. On meet.jit.si, the first person may need to authenticate with Google, GitHub, or Facebook or wait for a moderator. This public service is for a project demo, not private medical consultations; anyone who receives the link may join, and the service does not guarantee availability.

Aarogyam only exposes joining from 10 minutes before the appointment through its scheduled end. Because meet.jit.si is a public service and the app does not control its servers, it cannot force-disconnect an ongoing call at the end time. Participants should leave the meeting themselves. Use a paid, appropriately configured telehealth/video provider before real patient use.

## AI assistant setup

The `ai-assistant` Edge Function is deployed to `arogyam-prod`, but it returns `AI_NOT_CONFIGURED` until a Gemini API key is saved as the Supabase function secret `GEMINI_API_KEY` (or `GEMINI_API_KEYS`). An adult project owner should create/manage the provider key and add it in **Supabase → Edge Functions → Secrets**. Do not put it in `.env`, any `VITE_` variable, Git, or the app bundle. The AI screen reports this missing-secret state clearly. After adding the secret, retry from the app; the deployed function can read the secret without putting it on user devices.

## What works in the app

- Verified clinician directory sorted by average rating, with search and specialty filter.
- Patient booking requests, cancellation, clinician accept/decline, and alternate-time proposal/acceptance.
- One rating per completed appointment; aggregates update the directory ranking without showing patient review records to other users.
- Clinician availability/profile controls and an admin certificate review queue.
- Appointment-bound JaaS call view with consent and camera/microphone controls supplied by JaaS.

## Remaining product setup

- Deploy the updated web client to Vercel and release the synced native projects to make the latest Care interface available everywhere.
- Add the Gemini API key secret described above to enable real AI replies.
- Bootstrap the first Arogyam administrator directly in SQL before reviewing clinician applications.
- The `appointment-video-token` Edge Function and JaaS secrets still need deployment/setup before real video calls can start.
- Real iOS and Android camera/microphone permission checks are still needed after building and installing the native app. Permission descriptions and manifest permissions are included.
- Payment checkout, audio-only mode, ratings comments, cancellations/refunds policy, and push notifications are not included yet.
- Cloud healthcare/privacy terms should be reviewed by the project owner before processing real patient consultations. The JaaS free tier is an integration option, not a statement of regulatory compliance.
