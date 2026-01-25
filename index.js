const ALLOWED_ORIGINS = new Set([
  "https://fivrate-frontend-ctg.pages.dev/",
  "http://localhost:3000",
  "http://localhost:8000",
]);

// Parse JSON from request
async function parseBody(request) {
  try {
    return await request.json();
  } catch (e) {
    return null;
  }
}

function corsHeaders(origin) {
  const headers = {
    "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
  };

  // Allow only your frontend (not everyone)
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Vary"] = "Origin";
  }

  return headers;
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    const url = new URL(request.url);

    // Preflight
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    // Health check
    if (url.pathname === "/api/health") {
      return new Response(
        JSON.stringify({ ok: true, service: "fivrate-api", ts: Date.now() }),
        {
          headers: {
            "content-type": "application/json",
            ...corsHeaders(origin),
          },
        }
      );
    }

    // ====== API ROUTES ======
    const pathname = url.pathname;

    // MongoDB Data API wrapper (Workers can't use native MongoDB driver)
    async function mongo(action, payload) {
      const apiUrl = env.MONGODB_DATA_API_URL;
      const apiKey = env.MONGODB_DATA_API_KEY;
      const dataSource = env.MONGODB_DATA_SOURCE;
      const database = env.MONGODB_DATABASE || "fivrate";

      if (!apiUrl || !apiKey || !dataSource || !database) {
        return new Response(JSON.stringify({ error: "MongoDB Data API not configured" }), {
          status: 500,
          headers: { "content-type": "application/json", ...corsHeaders(origin) },
        });
      }

      const body = JSON.stringify({ dataSource, database, ...payload });
      return fetch(`${apiUrl}/action/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "api-key": apiKey },
        body,
      });
    }

    // GET /api/subjects
    if (pathname === "/api/subjects" && request.method === "GET") {
      try {
        const res = await mongo("find", { collection: "subjects", filter: {}, limit: 100 });
        const json = await res.json();
        return new Response(JSON.stringify(json?.documents || []), {
          status: 200,
          headers: { "content-type": "application/json", ...corsHeaders(origin) },
        });
      } catch (err) {
        console.error("Error fetching subjects:", err);
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: { "content-type": "application/json", ...corsHeaders(origin) },
        });
      }
    }

    // POST /api/subjects
    if (pathname === "/api/subjects" && request.method === "POST") {
      try {
        const body = await parseBody(request);
        if (!body) {
          return new Response(JSON.stringify({ error: "Invalid JSON" }), {
            status: 400,
            headers: { "content-type": "application/json", ...corsHeaders(origin) },
          });
        }
        const doc = { ...body, createdAt: new Date().toISOString() };
        const res = await mongo("insertOne", { collection: "subjects", document: doc });
        const json = await res.json();
        return new Response(JSON.stringify({ id: json?.insertedId, ...doc }), {
          status: 201,
          headers: { "content-type": "application/json", ...corsHeaders(origin) },
        });
      } catch (err) {
        console.error("Error creating subject:", err);
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: { "content-type": "application/json", ...corsHeaders(origin) },
        });
      }
    }

    // GET /api/subjects/:id/reviews
    const reviewsMatch = pathname.match(/^\/api\/subjects\/([^/]+)\/reviews$/);
    if (reviewsMatch && request.method === "GET") {
      try {
        const subjectId = reviewsMatch[1];
        const res = await mongo("find", {
          collection: "reviews",
          filter: { subjectId: { $oid: subjectId } },
          limit: 50,
        });
        const json = await res.json();
        return new Response(JSON.stringify(json?.documents || []), {
          status: 200,
          headers: { "content-type": "application/json", ...corsHeaders(origin) },
        });
      } catch (err) {
        console.error("Error fetching reviews:", err);
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: { "content-type": "application/json", ...corsHeaders(origin) },
        });
      }
    }

    // POST /api/subjects/:id/reviews
    if (reviewsMatch && request.method === "POST") {
      try {
        const subjectId = reviewsMatch[1];
        const body = await parseBody(request);
        if (!body) {
          return new Response(JSON.stringify({ error: "Invalid JSON" }), {
            status: 400,
            headers: { "content-type": "application/json", ...corsHeaders(origin) },
          });
        }
        const doc = {
          subjectId: { $oid: subjectId },
          rating: Number(body?.rating ?? 5),
          text: String(body?.text || ""),
          email: String(body?.email || "").toLowerCase(),
          createdAt: new Date().toISOString(),
        };
        const res = await mongo("insertOne", { collection: "reviews", document: doc });
        const json = await res.json();
        return new Response(JSON.stringify({ id: json?.insertedId, ...doc }), {
          status: 201,
          headers: { "content-type": "application/json", ...corsHeaders(origin) },
        });
      } catch (err) {
        console.error("Error creating review:", err);
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: { "content-type": "application/json", ...corsHeaders(origin) },
        });
      }
    }

    // Wiki proxy endpoints used by the frontend
    if (pathname === "/api/wiki/summary" && request.method === "GET") {
      const title = url.searchParams.get("title") || "";
      const r = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`);
      const json = await r.json();
      return new Response(JSON.stringify(json), {
        headers: { "content-type": "application/json", ...corsHeaders(origin) },
      });
    }
    if (pathname === "/api/wiki/search" && request.method === "GET") {
      const q = url.searchParams.get("q") || "";
      const limit = url.searchParams.get("limit") || "10";
      const offset = url.searchParams.get("offset") || "0";
      const r = await fetch(`https://en.wikipedia.org/w/rest.php/v1/search/title?q=${encodeURIComponent(q)}&limit=${limit}&offset=${offset}`);
      const json = await r.json();
      return new Response(JSON.stringify(json), {
        headers: { "content-type": "application/json", ...corsHeaders(origin) },
      });
    }

    // Default
    return new Response("fivrate api is running", {
      status: 200,
      headers: corsHeaders(origin),
    });
  },
};
