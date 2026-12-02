const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

type RequestBody = {
  message?: unknown;
  language?: unknown;
  profile?: { age?: unknown; gender?: unknown; height?: unknown; weight?: unknown; conditions?: unknown; food?: unknown };
  health?: { heartRate?: unknown; bloodPressure?: unknown; temperature?: unknown; stepsToday?: unknown; waterToday?: unknown };
};

const jsonResponse = (body: Record<string, unknown>, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, "Content-Type": "application/json" },
});

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "METHOD_NOT_ALLOWED" }, 405);

  try {
    const body = await req.json() as RequestBody;
    const message = typeof body.message === "string" ? body.message.trim().slice(0, 1000) : "";
    if (!message) return jsonResponse({ error: "EMPTY_MESSAGE" }, 400);
    const language = body.language === "hi" ? "Hindi" : "English";
    const context = JSON.stringify({ profile: body.profile ?? {}, health: body.health ?? {} });
    const apiKeys = [
      ...(Deno.env.get("GEMINI_API_KEYS") ?? "").split(/[\s,]+/),
      Deno.env.get("GEMINI_API_KEY") ?? "",
    ].map((key) => key.trim()).filter(Boolean);
    if (!apiKeys.length) return jsonResponse({ error: "AI_NOT_CONFIGURED" }, 503);

    const prompt = "You are Arogyam, a kind health information helper. Reply in " + language + ". Give one short plain-language sentence under 25 words. Never diagnose, prescribe, or recommend changing medicine doses. Encourage a trusted adult and qualified health professional for personal concerns. For urgent danger, tell the user to contact local emergency services. Do not invent readings. Optional user context: " + context + " Question: " + message;
    const models = ["gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.5-flash-lite"];
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 17_000);
    let reply = "";
    try {
      for (const apiKey of apiKeys) {
        for (const model of models) {
          if (controller.signal.aborted) break;
          try {
            const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent", {
              method: "POST",
              headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
              body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2, maxOutputTokens: 256 } }),
              signal: controller.signal,
            });
            if (!response.ok) {
              console.error("Gemini request failed", response.status);
              continue;
            }
            const data = await response.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }> };
            const parts = data.candidates?.[0]?.content?.parts ?? [];
            reply = (parts.find((part) => part.text && !part.thought)?.text ?? "").trim();
            if (reply) break;
          } catch (error) {
            if (!controller.signal.aborted) console.error("Gemini request failed", error instanceof Error ? error.message : "network error");
          }
        }
        if (reply || controller.signal.aborted) break;
      }
    } finally {
      clearTimeout(timeout);
    }
    if (!reply) return jsonResponse({ error: "AI_PROVIDER_UNAVAILABLE" }, 502);
    return jsonResponse({ reply, demo: false });
  } catch (error) {
    console.error("AI assistant failed", error instanceof Error ? error.message : "unknown error");
    return jsonResponse({ error: "AI_PROVIDER_UNAVAILABLE" }, 500);
  }
});
