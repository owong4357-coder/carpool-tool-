// Server side: saves plans in Netlify Blobs on YOUR Netlify account. No secrets live in the web page.
import { getStore } from "@netlify/blobs";
export const config = { path: "/api/*" };
const J = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json" } });
export default async (req) => {
  const s = getStore({ name: "carpool", consistency: "strong" });
  const p = new URL(req.url).pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  const all = async () => {
    const { blobs } = await s.list({ prefix: "event-" });
    return (await Promise.all(blobs.map((b) => s.get(b.key, { type: "json" })))).filter(Boolean);
  };
  if (p[0] === "geocode") { // address search (OpenStreetMap), limited to the Melbourne area
    const q = (new URL(req.url).searchParams.get("q") || "").slice(0, 120);
    if (!q) return J([]);
    try {
      const r = await fetch("https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&countrycodes=au&bounded=1&viewbox=144.4,-37.5,145.6,-38.4&q=" + encodeURIComponent(q),
        { headers: { "user-agent": "carpool-planner/1.0 (Wattle Fellowship event tool)", "accept-language": "en-AU" } });
      const d = await r.json();
      return J(d.map((x) => {
        const a = x.address || {}, sub = a.suburb || a.neighbourhood || a.town || a.city_district || a.city || "";
        const first = x.name || [a.house_number, a.road].filter(Boolean).join(" ");
        const label = [...new Set([first, sub, a.postcode].filter(Boolean))].join(", ");
        return { label: label || x.display_name.split(", ").slice(0, 3).join(", "), lat: +x.lat, lng: +x.lon, postcode: a.postcode || "", suburb: sub };
      }));
    } catch { return J({ error: "Search failed" }, 502); }
  }
  if (p[0] === "backup") return J(await all()); // every event, for the backup button
  if (p[0] !== "events") return J({ error: "not found" }, 404);
  if (!p[1]) {
    const l = (await all()).map(({ id, name, date, updated }) => ({ id, name, date, updated }));
    return J(l.sort((a, b) => (b.date || "").localeCompare(a.date || "")));
  }
  const id = p[1].replace(/[^\w-]/g, ""), key = "event-" + id;
  const cur = await s.get(key, { type: "json" });
  if (req.method === "GET") return cur ? J(cur) : J({ error: "missing" }, 404);
  const body = await req.json();
  const save = async (e) => { e.rev = (cur?.rev || 0) + 1; e.updated = Date.now(); await s.setJSON(key, e); return J(e); };
  if (p[2] === "move") { // gentle edit: changes ONE person on the latest saved plan
    if (!cur) return J({ error: "missing" }, 404);
    const { personId, to } = body, cars = cur.cars || {};
    if (to !== "unassigned") {
      const d = cur.people.find((x) => x.id === to && x.driver);
      if (!d) return J({ error: "That car no longer exists" }, 400);
      if ((cars[to] || []).filter((i) => i !== personId).length >= d.seats) return J({ error: "That car is full" }, 400);
    }
    for (const k in cars) cars[k] = cars[k].filter((i) => i !== personId);
    if (to !== "unassigned") cars[to] = [...(cars[to] || []), personId];
    cur.cars = cars;
    return save(cur);
  }
  if (req.method === "PUT") {
    if (cur && body.rev !== cur.rev) return J({ error: "conflict", latest: cur }, 409);
    body.id = id;
    return save(body);
  }
  return J({ error: "bad request" }, 400);
};
