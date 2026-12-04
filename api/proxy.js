const API_BASE = "https://v3.football.api-sports.io";

function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

export default async function handler(req, res) {
  setCors(res);

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "GET") {
    return res.status(405).json({ error: "Csak GET kérések támogatottak." });
  }

  const apiKey = process.env.API_FOOTBALL_KEY;
  const route = String(req.query.route || "health").replace(/^\/+|\/+$/g, "");

  if (route === "" || route === "health") {
    return res.status(200).json({
      ok: true,
      service: "foci-elemzo-vercel-proxy",
      hasApiKey: Boolean(apiKey),
      endpoints: [
        "/matches/today",
        "/odds?fixture={id}",
        "/odds/live?fixture={id}",
        "/predictions?fixture={id}",
      ],
    });
  }

  if (!apiKey) {
    return res
      .status(500)
      .json({ error: "Hiányzik az API_FOOTBALL_KEY környezeti változó." });
  }

  let upstreamPath = "";
  let ttlSeconds = 0;

  if (route === "matches/today") {
    const dateParam = typeof req.query.date === "string" ? req.query.date : "";
    const date = /^\d{4}-\d{2}-\d{2}$/.test(dateParam)
      ? dateParam
      : new Date().toISOString().slice(0, 10);
    upstreamPath = `/fixtures?date=${date}`;
    ttlSeconds = 180;
  } else if (route === "odds") {
    const fixture = String(req.query.fixture || "");
    if (!/^\d+$/.test(fixture)) {
      return res.status(400).json({ error: "Érvénytelen vagy hiányzó fixture paraméter." });
    }
    upstreamPath = `/odds?fixture=${fixture}`;
    ttlSeconds = 900;
  } else if (route === "odds/live") {
    const fixture = String(req.query.fixture || "");
    if (!/^\d+$/.test(fixture)) {
      return res.status(400).json({ error: "Érvénytelen vagy hiányzó fixture paraméter." });
    }
    upstreamPath = `/odds/live?fixture=${fixture}`;
    ttlSeconds = 60;
  } else if (route === "predictions") {
    const fixture = String(req.query.fixture || "");
    if (!/^\d+$/.test(fixture)) {
      return res.status(400).json({ error: "Érvénytelen vagy hiányzó fixture paraméter." });
    }
    upstreamPath = `/predictions?fixture=${fixture}`;
    ttlSeconds = 1800;
  } else {
    return res.status(404).json({ error: "Ismeretlen végpont." });
  }

  try {
    const upstreamRes = await fetch(`${API_BASE}${upstreamPath}`, {
      headers: {
        "x-apisports-key": apiKey,
      },
    });

    const text = await upstreamRes.text();
    let hasApiErrors = false;
    try {
      const parsed = JSON.parse(text);
      if (parsed && parsed.errors && Object.keys(parsed.errors).length > 0) {
        hasApiErrors = true;
      }
    } catch {
      hasApiErrors = true;
    }

    const forceFresh = req.query.fresh === "1";
    if (upstreamRes.ok && !hasApiErrors && ttlSeconds > 0 && !forceFresh) {
      res.setHeader(
        "Cache-Control",
        `public, s-maxage=${ttlSeconds}, stale-while-revalidate=60`
      );
    } else {
      res.setHeader("Cache-Control", "no-store");
    }

    res.setHeader("Content-Type", "application/json; charset=utf-8");
    return res.status(upstreamRes.status).send(text);
  } catch (err) {
    return res.status(502).json({
      error: "Nem sikerült elérni az API-Football szervert.",
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}
