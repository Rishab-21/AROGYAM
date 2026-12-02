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
4. Deploy the `appointment-video-token` Edge Function and updated `phone-account` function. The video-token function requires a signed-in caller.

## Free video provider setup

The integration uses Jitsi as a Service (JaaS), whose current developer plan includes up to 25 monthly active users. A trusted adult who owns the project should check the current terms and any usage charges before enabling it. Public `meet.jit.si` is not used because Jitsi says it is for testing, not production.

Create the JaaS app and API key, then store these values only as Supabase Edge Function secrets:

- `JAAS_APP_ID`
- `JAAS_API_KEY_ID` — the key ID suffix only (the part after the slash in the complete JaaS `kid`)
- `JAAS_PRIVATE_KEY` — PKCS#8 PEM private key, with newlines preserved or encoded as `\\n`

If the downloaded key is PKCS#1 (`BEGIN RSA PRIVATE KEY`), convert it to PKCS#8 before adding it as a secret. Never place the private key in Vite variables, app code, Git, or chat. Then deploy `appointment-video-token`.

The function issues a short-lived JWT for one appointment room to only the signed-in patient or assigned verified clinician. It checks confirmed status, participant identity, and the join window, disables recording/transcription features, and stores only the room identifier and expiry. The call view asks for explicit consent before sending audio/video to 8x8. The free tier is a prototype option and is not a statement of compliance with healthcare privacy laws.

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
