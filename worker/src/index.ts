export interface Env {
  API_FOOTBALL_KEY: string;
}

const API_BASE = "https://v3.football.api-sports.io";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function jsonResponse(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

async function proxyApiFootball(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  upstreamPath: string,
  ttlSeconds: number
): Promise<Response> {
  if (!env.API_FOOTBALL_KEY) {
    return jsonResponse(
      { error: "Hiányzik az API_FOOTBALL_KEY secret a Cloudflare Workerből." },
      500
    );
  }

  const cache = caches.default;
  const cacheKey = new Request(request.url, { method: "GET" });
  const cached = await cache.match(cacheKey);
  if (cached) {
    const hitHeaders = new Headers(cached.headers);
    hitHeaders.set("X-Cache", "HIT");
    return new Response(cached.body, {
      status: cached.status,
      headers: hitHeaders,
    });
  }

  const upstreamUrl = `${API_BASE}${upstreamPath}`;
  const upstreamRes = await fetch(upstreamUrl, {
    headers: {
      "x-apisports-key": env.API_FOOTBALL_KEY,
    },
  });

  const text = await upstreamRes.text();
  if (!upstreamRes.ok) {
    return new Response(text, {
      status: upstreamRes.status,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        ...CORS_HEADERS,
        "X-Cache": "MISS",
      },
    });
  }

  let hasApiErrors = false;
  try {
    const parsed = JSON.parse(text);
    if (parsed && parsed.errors && Object.keys(parsed.errors).length > 0) {
      hasApiErrors = true;
    }
  } catch {
    hasApiErrors = true;
  }

  const responseHeaders: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    ...CORS_HEADERS,
    "X-Cache": "MISS",
  };

  if (!hasApiErrors && ttlSeconds > 0) {
    responseHeaders["Cache-Control"] = `public, max-age=${ttlSeconds}`;
  } else {
    responseHeaders["Cache-Control"] = "no-store";
  }

  const response = new Response(text, {
    status: 200,
    headers: responseHeaders,
  });

  if (!hasApiErrors && ttlSeconds > 0) {
    ctx.waitUntil(cache.put(cacheKey, response.clone()));
  }

  return response;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (request.method !== "GET") {
      return jsonResponse({ error: "Csak GET kérések támogatottak." }, 405);
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (path === "/" || path === "/health") {
      return jsonResponse({
        ok: true,
        service: "foci-elemzo-worker",
        hasApiKey: Boolean(env.API_FOOTBALL_KEY),
        endpoints: [
          "/matches/today",
          "/odds?fixture={id}",
          "/odds/live?fixture={id}",
          "/predictions?fixture={id}",
        ],
      });
    }

    if (path === "/matches/today") {
      const dateParam = url.searchParams.get("date");
      const date =
        dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)
          ? dateParam
          : new Date().toISOString().slice(0, 10);
      return proxyApiFootball(request, env, ctx, `/fixtures?date=${date}`, 180);
    }

    if (path === "/odds") {
      const fixture = url.searchParams.get("fixture");
      if (!fixture || !/^\d+$/.test(fixture)) {
        return jsonResponse({ error: "Érvénytelen vagy hiányzó fixture paraméter." }, 400);
      }
      return proxyApiFootball(request, env, ctx, `/odds?fixture=${fixture}`, 900);
    }

    if (path === "/odds/live") {
      const fixture = url.searchParams.get("fixture");
      if (!fixture || !/^\d+$/.test(fixture)) {
        return jsonResponse({ error: "Érvénytelen vagy hiányzó fixture paraméter." }, 400);
      }
      return proxyApiFootball(request, env, ctx, `/odds/live?fixture=${fixture}`, 60);
    }

    if (path === "/predictions") {
      const fixture = url.searchParams.get("fixture");
      if (!fixture || !/^\d+$/.test(fixture)) {
        return jsonResponse({ error: "Érvénytelen vagy hiányzó fixture paraméter." }, 400);
      }
      return proxyApiFootball(request, env, ctx, `/predictions?fixture=${fixture}`, 1800);
    }

    return jsonResponse({ error: "Ismeretlen végpont." }, 404);
  },
};
