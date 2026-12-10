import { and, desc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/netlify-db";
import { events } from "../../db/schema.ts";

export const config = { path: "/api/*" };

function json(body, status = 200) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

function validId(value) {
  return typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(value) &&
    !Object.hasOwn(Object.prototype, value) && value !== "unassigned";
}

function asEvent({ id, name, date, updated, rev, plan }) {
  return { ...plan, id, name, date, updated, rev };
}

function validEvent(body) {
  if (!body || ![body.name, body.date, body.destLabel, body.destZone].every(value => typeof value === "string") ||
      !Number.isInteger(body.rev) || body.rev < 0 || !Array.isArray(body.people) ||
      !body.cars || typeof body.cars !== "object" || Array.isArray(body.cars)) return false;

  const ids = new Set();
  for (const person of body.people) {
    if (!person || !validId(person.id) || ids.has(person.id) ||
        ![person.name, person.suburb, person.zone].every(value => typeof value === "string") ||
        typeof person.driver !== "boolean" || !Number.isFinite(person.seats) || person.seats < 0) return false;
    ids.add(person.id);
  }
  return Object.entries(body.cars).every(([driverId, passengers]) =>
    ids.has(driverId) && Array.isArray(passengers) && passengers.every(id => ids.has(id)));
}

export default async function handler(request) {
  const [, , resource, id, action, extra] = new URL(request.url).pathname.split("/");
  const method = request.method;
  const isBackup = resource === "backup" && id === undefined;
  const isList = resource === "events" && id === undefined;
  const isEvent = resource === "events" && validId(id) && action === undefined;
  const isMove = resource === "events" && validId(id) && action === "move" && extra === undefined;

  if (!(isBackup || isList || isEvent || isMove)) return json({ error: "Not found" }, 404);
  if (!(isMove ? method === "POST" : method === "GET" || (isEvent && method === "PUT"))) {
    return json({ error: "Method not allowed" }, 405);
  }

  let body;
  if (method !== "GET") {
    try {
      body = await request.json();
    } catch {
      return json({ error: "Invalid JSON" }, 400);
    }
    if (isMove ? (!validId(body?.personId) || !(body.to === "unassigned" || validId(body.to))) : !validEvent(body)) {
      return json({ error: "Invalid event or assignment" }, 400);
    }
  }

  try {
    const db = drizzle();
    if (isList) {
      return json(await db.select({ id: events.id, name: events.name, date: events.date, updated: events.updated })
        .from(events).orderBy(desc(events.date), desc(events.updated)));
    }
    if (isBackup) return json((await db.select().from(events)).map(asEvent));

    const find = async () => (await db.select().from(events).where(eq(events.id, id)))[0];
    const current = await find();
    if (method === "GET") return current ? json(asEvent(current)) : json({ error: "Event not found" }, 404);
    const conflict = latest => json({ error: "conflict", latest: asEvent(latest) }, 409);
    const update = async (previous, changes) => (await db.update(events)
      .set({ ...changes, rev: previous.rev + 1, updated: Date.now() })
      .where(and(eq(events.id, id), eq(events.rev, previous.rev))).returning())[0];

    if (isMove) {
      let latest = current;
      for (let attempt = 0; attempt < 3; attempt++) {
        if (!latest) return json({ error: "Event not found" }, 404);
        const { people, cars } = latest.plan;
        if (!people.some(person => person.id === body.personId && !person.driver)) {
          return json({ error: "That passenger no longer exists" }, 400);
        }
        const nextCars = Object.fromEntries(Object.entries(cars).map(([driverId, passengers]) =>
          [driverId, passengers.filter(passenger => passenger !== body.personId)]));
        if (body.to !== "unassigned") {
          const driver = people.find(person => person.id === body.to && person.driver);
          if (!driver) return json({ error: "That car no longer exists" }, 400);
          const passengers = nextCars[body.to] ?? [];
          if (passengers.length >= driver.seats) return json({ error: "That car is full" }, 400);
          nextCars[body.to] = [...passengers, body.personId];
        }
        const saved = await update(latest, { plan: { ...latest.plan, cars: nextCars } });
        if (saved) return json(asEvent(saved));
        latest = await find();
      }
      return json({ error: "Another edit was saved. Please try again." }, 409);
    }

    const { name, date, destLabel, destZone, people, cars, rev } = body;
    const changes = { name, date, plan: { destLabel, destZone, people, cars } };
    if (current && rev !== current.rev) return conflict(current);
    const saved = current ? await update(current, changes) : (await db.insert(events)
      .values({ id, ...changes, rev: 1, updated: Date.now() }).onConflictDoNothing().returning())[0];
    if (saved) return json(asEvent(saved));
    const latest = await find();
    return latest ? conflict(latest) : json({ error: "Event not found" }, 404);
  } catch {
    return json({ error: "Event storage is unavailable" }, 503);
  }
}
