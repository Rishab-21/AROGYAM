import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const respond = (body: Record<string, unknown>, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, "Content-Type": "application/json" },
});
const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
const encodeJson = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== "POST") return respond({ error: "Method not allowed." }, 405);
  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return respond({ error: "Sign in to join an appointment." }, 401);
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SECRET_KEYS")
    ? (JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS")!) as Record<string, string>).default
    : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const jaasAppId = Deno.env.get("JAAS_APP_ID");
  const jaasKeyId = Deno.env.get("JAAS_API_KEY_ID");
  const jaasPrivateKey = Deno.env.get("JAAS_PRIVATE_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey) return respond({ error: "Appointment access is not configured." }, 503);
  if (!jaasAppId || !jaasKeyId || !jaasPrivateKey) return respond({ error: "Free video calling is not configured yet. The project owner must add the JaaS signing keys in Supabase secrets.", code: "VIDEO_NOT_CONFIGURED" }, 503);

  try {
    const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
    const { data: { user }, error: authError } = await userClient.auth.getUser();
    if (authError || !user) return respond({ error: "Your sign-in has expired. Sign in again." }, 401);
    const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const body = await req.json().catch(() => ({})) as { appointmentId?: unknown };
    const appointmentId = typeof body.appointmentId === "string" ? body.appointmentId : "";
    if (!/^[0-9a-f-]{36}$/i.test(appointmentId)) return respond({ error: "Choose a valid appointment." }, 400);

    const { data: appointment, error } = await admin.from("appointments")
      .select("id,user_id,provider_id,appointment_date,appointment_time,duration_minutes,appointment_kind,appointment_status,video_room_name,video_room_expires_at")
      .eq("id", appointmentId).maybeSingle();
    if (error || !appointment) return respond({ error: "Appointment not found." }, 404);
    const isPatient = appointment.user_id === user.id;
    const isAssignedProvider = appointment.provider_id === user.id;
    if (!isPatient && !isAssignedProvider) return respond({ error: "You are not a participant in this appointment." }, 403);
    if (appointment.appointment_kind !== "video" || !appointment.provider_id || appointment.appointment_status !== "confirmed") {
      return respond({ error: "Only confirmed video appointments can start a call." }, 409);
    }
    const [{ data: providerRole }, { data: application }] = await Promise.all([
      admin.from("user_roles").select("role").eq("user_id", appointment.provider_id).maybeSingle(),
      admin.from("professional_applications").select("review_status").eq("user_id", appointment.provider_id).maybeSingle(),
    ]);
    if (!providerRole || !["doctor", "nurse"].includes(providerRole.role) || application?.review_status !== "verified") {
      return respond({ error: "This professional is not verified for consultations." }, 403);
    }
    const start = new Date(`${appointment.appointment_date}T${appointment.appointment_time}Z`);
    const end = new Date(start.getTime() + Number(appointment.duration_minutes) * 60_000);
    const now = Date.now();
    if (now < start.getTime() - 10 * 60_000 || now > end.getTime() + 15 * 60_000) {
      return respond({ error: "The join window is 10 minutes before the appointment through 15 minutes after it ends." }, 409);
    }

    const roomName = typeof appointment.video_room_name === "string" && appointment.video_room_name.startsWith(`${jaasAppId}/`)
      ? appointment.video_room_name : `${jaasAppId}/${crypto.randomUUID()}`;
    const expiry = Math.floor((end.getTime() + 15 * 60_000) / 1000);
    if (appointment.video_room_name !== roomName || !appointment.video_room_expires_at || new Date(appointment.video_room_expires_at).getTime() < now) {
      const { error: saveRoomError } = await admin.from("appointments").update({
        video_room_name: roomName, video_room_url: null, video_room_expires_at: new Date(expiry * 1000).toISOString(),
      }).eq("id", appointment.id);
      if (saveRoomError) return respond({ error: "Could not save the private appointment room." }, 500);
    }

    const header = encodeJson({ alg: "RS256", typ: "JWT", kid: `${jaasAppId}/${jaasKeyId}` });
    const room = roomName.slice(`${jaasAppId}/`.length);
    const issuedAt = Math.floor(now / 1000);
    const payload = encodeJson({
      aud: "jitsi", iss: "chat", sub: jaasAppId, room,
      nbf: issuedAt - 30, exp: expiry,
      context: {
        user: { id: user.id, name: isAssignedProvider ? "Verified clinician" : "Patient", moderator: isAssignedProvider ? "true" : "false" },
        features: { livestreaming: false, recording: false, transcription: false, "outbound-call": false, "sip-outbound-call": false },
      },
    });
    const pem = jaasPrivateKey.replace(/\\n/g, "\n").replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "");
    const binary = Uint8Array.from(atob(pem), c => c.charCodeAt(0));
    const signingKey = await crypto.subtle.importKey("pkcs8", binary, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
    const signingInput = `${header}.${payload}`;
    const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", signingKey, new TextEncoder().encode(signingInput)));
    const jwt = `${signingInput}.${base64url(signature)}`;
    return respond({ domain: "8x8.vc", appId: jaasAppId, roomName, jwt });
  } catch (error) {
    console.error("Appointment video token failed", error instanceof Error ? error.message : "unknown error");
    return respond({ error: "Could not prepare this consultation. Please check the JaaS key format and try again." }, 500);
  }
});
