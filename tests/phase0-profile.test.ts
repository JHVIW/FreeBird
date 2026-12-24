import { describe, expect, it } from "vitest";
import template from "../docs/fase-0/aansluitstaat.json";
import reference from "./fixtures/fase-0.json";
import { openFields, participation, profileSchema, type Tax } from "../scripts/phase0/profile";

const date = reference.month.date;

function scenario(...taxes: Tax[]) {
  const p = profileSchema.parse(template);
  p.asOf = date;
  p.units = p.units.filter(u => taxes.includes(u.tax));
  for (const u of p.units) {
    for (const m of u.members) {
      m.from = "2026-01-01";
      m.evidence = "Synthetische test " + u.id;
    }
  }
  return p;
}

describe("FB-01 aansluitstaat", () => {
  it("laat ontbrekende gegevens open, ook wanneer beide eenheden voorzien zijn", () => {
    const p = profileSchema.parse(template);
    expect(p.entities.map(e => e.id)).toEqual(["H", "A", "B", "C"]);
    expect(p.units.map(u => u.tax)).toEqual(["BTW", "VPB"]);
    for (const u of p.units) {
      expect(u.members.map(m => m.entity)).toEqual(p.entities.map(e => e.id));
      for (const m of u.members) expect(participation(p, m.entity, u.tax, date).status).toBe("onbekend");
    }
    expect(openFields(p)).toContain("units.0.members.0.from");
    expect(openFields(p)).not.toContain("units.0.members.0.until");
  });

  it.each([
    { taxes: ["BTW", "VPB"], btw: "lid", vpb: "lid" },
    { taxes: ["BTW"], btw: "lid", vpb: "geen-deelname" },
    { taxes: ["VPB"], btw: "geen-deelname", vpb: "lid" },
    { taxes: [], btw: "geen-deelname", vpb: "geen-deelname" },
  ] satisfies { taxes: Tax[]; btw: string; vpb: string }[])("onderscheidt $taxes onafhankelijk van eigendom", ({ taxes, btw, vpb }) => {
    const p = profileSchema.parse(scenario(...taxes));
    for (const e of p.entities) {
      expect(participation(p, e.id, "BTW", date).status).toBe(btw);
      expect(participation(p, e.id, "VPB", date).status).toBe(vpb);
    }
  });

  it("accepteert een losse administratie zonder holding of eenheden", () => {
    const p = scenario();
    p.ownership = [];
    p.entities = [{ ...p.entities[0], id: "solo", legalForm: "eenmanszaak" }];
    expect(profileSchema.parse(p).entities).toHaveLength(1);
    expect(participation(p, "solo", "BTW", date).status).toBe("geen-deelname");
  });

  it("laat de samenstelling en looptijd per belasting verschillen", () => {
    const p = scenario("BTW", "VPB");
    p.units[0].members.pop();
    const a = p.units[0].members[1];
    a.from = "2026-04-01";
    a.until = "2026-07-01";
    expect(participation(p, "C", "BTW", date).status).toBe("geen-deelname");
    expect(participation(p, "C", "VPB", date).status).toBe("lid");
    expect(participation(p, "A", "BTW", date).status).toBe("geen-deelname");
    expect(participation(p, "A", "BTW", a.from)).toEqual({ status: "lid", unit: "FE-BTW" });
    expect(participation(p, "A", "BTW", "2026-06-30").status).toBe("lid");
    expect(participation(p, "A", "BTW", a.until).status).toBe("geen-deelname");
    a.evidence = null;
    expect(participation(p, "A", "BTW", a.from).status).toBe("onbekend");
  });

  it("weigert ongeldige verwijzingen, datums en dubbele of overlappende deelnames", () => {
    const p = scenario("BTW");
    const a = p.units[0].members[1];
    for (const change of [{ entity: "X" }, { from: "2026-02-30" }, { until: a.from }]) {
      const bad = structuredClone(p);
      Object.assign(bad.units[0].members[1], change);
      expect(profileSchema.safeParse(bad).success).toBe(false);
    }
    const next = { ...a, from: "2026-07-01" };
    p.units.push({ ...p.units[0], id: "andere", representative: null, members: [next] });
    expect(profileSchema.safeParse(p).success).toBe(false);
    a.until = next.from;
    expect(profileSchema.safeParse(p).success).toBe(true);
    a.from = null;
    a.until = null;
    expect(participation(p, "A", "BTW", next.from).status).toBe("onbekend");
    p.units.reverse();
    expect(participation(p, "A", "BTW", next.from).status).toBe("onbekend");
  });
});
