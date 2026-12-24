import { z } from "zod";

// Inventarisatie voor fase 0. Geen koppeling met de productiedatabase.
const id = z.string().trim().min(1);
const field = id.nullable();
const date = z.iso.date();
const member = z.strictObject({
  entity: id, from: date.nullable(), until: date.nullable(), evidence: field,
});
const unit = z.strictObject({
  id, tax: z.enum(["BTW", "VPB"]), representative: field, filingNumber: field,
  period: field, payingEntity: field, allocation: field,
  roles: z.strictObject({ review: field, file: field, pay: field }),
  members: z.array(member).min(1),
});
const entity = z.strictObject({
  id, legalName: field, legalForm: id, kvk: field, vatId: field, bank: field, mailbox: field,
  financialYearStart: date.nullable(),
  source: z.strictObject({ system: field, exportRef: field, importMethod: field, exceptions: field }),
  roles: z.strictObject({ book: field, review: field }),
});

export const profileSchema = z.strictObject({
  asOf: date.nullable(),
  entities: z.array(entity).min(1),
  ownership: z.array(z.strictObject({
    parent: id, subsidiary: id, shareBp: z.int().min(1).max(10_000).nullable(),
    from: date.nullable().optional(), until: date.nullable().optional(),
  })),
  units: z.array(unit),
  costSharing: field,
}).superRefine((profile, ctx) => {
  function issue(path: (string | number)[], message: string) {
    ctx.addIssue({ code: "custom", path, message });
  }
  const ids = new Set(profile.entities.map(e => e.id));
  if (ids.size !== profile.entities.length) issue(["entities"], "Dubbele administratiecode");
  if (new Set(profile.units.map(u => u.id)).size !== profile.units.length)
    issue(["units"], "Dubbele eenheidscode");

  profile.ownership.forEach((o, i) => {
    if (o.from && o.until && o.until <= o.from) issue(["ownership", i], "Ongeldige periode");
    if (!ids.has(o.parent) || !ids.has(o.subsidiary) || o.parent === o.subsidiary)
      issue(["ownership", i], "Ongeldige moeder of dochter");
  });

  // Twee gedateerde intervallen mogen elkaar raken, maar niet overlappen.
  const intervals = new Map<string, z.infer<typeof member>[]>();
  profile.units.forEach((u, i) => {
    for (const role of ["representative", "payingEntity"] as const) {
      if (u[role] && !u.members.some(m => m.entity === u[role]))
        issue(["units", i, role], "Kies een deelnemende administratie");
    }
    u.members.forEach((m, j) => {
      const path = ["units", i, "members", j];
      if (!ids.has(m.entity)) issue(path, "Onbekende administratie");
      if (m.from && m.until && m.from >= m.until) issue(path, "Einddatum moet na ingang liggen");
      const key = u.tax + "/" + m.entity;
      const previous = intervals.get(key) ?? [];
      if (previous.some(p => (!p.from && !m.from) ||
        (p.from && m.from && (!p.until || m.from < p.until) && (!m.until || p.from < m.until))))
        issue(path, "Dubbele of overlappende deelname voor deze belasting");
      previous.push(m);
      intervals.set(key, previous);
    });
  });
});

export type Profile = z.infer<typeof profileSchema>;
export type Tax = Profile["units"][number]["tax"];

// Alleen voor vergelijking van de inventarisatie. Geen automatische boeking of fiscaal oordeel.
export function participation(profile: Profile, entityId: string, tax: Tax, on: string) {
  date.parse(on);
  if (!profile.entities.some(e => e.id === entityId)) throw new Error("Onbekende administratie");
  let unitId: string | undefined;
  for (const u of profile.units.filter(u => u.tax === tax)) {
    for (const m of u.members) {
      if (m.entity !== entityId || (m.until && on >= m.until) || (m.from && on < m.from)) continue;
      if (!m.from || !m.evidence) return { status: "onbekend" } as const;
      unitId = u.id;
    }
  }
  if (unitId) return { status: "lid", unit: unitId } as const;
  return { status: "geen-deelname" } as const;
}

// Toon alleen veldpaden. Geen namen, nummers of bewijsstukken in de console.
export function openFields(profile: Profile) {
  const pending: string[] = [];
  function visit(value: unknown, path: string[]) {
    if (value === null) {
      if (path.at(-1) !== "until") pending.push(path.join("."));
    } else if (typeof value === "object") {
      for (const [key, next] of Object.entries(value)) visit(next, [...path, key]);
    }
  }
  visit(profile, []);
  return pending;
}
