const test = require("node:test");
const assert = require("node:assert/strict");

test("combining audits keeps their categories and saved work together", async () => {
  const { createServer } = await import("vite");
  const server = await createServer({ server: { middlewareMode: true }, appType: "custom" });
  try {
    const { combineAudits } = await server.ssrLoadModule("/src/lib/inventory.js");
    const { caseAbbreviation, exportFilename } = await server.ssrLoadModule("/src/lib/export.js");
    const current = {
      id: "md", name: "MD audit", category: "MD - Mens", status: "in-progress",
      items: [{ sku: "1", quantity: 2 }], scans: [{ id: "scan-1", sku: "1", qty: 1 }],
      completedLocations: ["100"], itemNotes: { "1": "Counted once" }, itemImages: { "1": ["md.png"] },
      finalNote: "MD note", startedAt: "2026-01-01T10:00:00Z", scheduledDate: "2026-01-01",
    };
    const other = {
      id: "mid", name: "MID audit", category: "MID - Jewelry", status: "in-progress",
      items: [{ sku: "2", quantity: 3 }], scans: [{ id: "scan-2", sku: "2", qty: 2 }],
      completedLocations: ["200"], itemNotes: { "1": "Rechecked", "2": "MID note" },
      itemImages: { "1": ["mid.png"] }, finalNote: "MID note",
      startedAt: "2026-01-02T10:00:00Z", scheduledDate: "2026-01-02",
    };

    const combined = combineAudits(current, other);

    assert.equal(combined.name, "MD - Mens + MID - Jewelry audit");
    assert.equal(combined.category, "MD - Mens + MID - Jewelry");
    assert.equal(caseAbbreviation(combined.category), "MD + MID");
    assert.match(exportFilename(combined, new Date("2026-01-03T12:00:00Z")), /^MD \+ MID - /);
    assert.deepEqual(combined.categories, ["MD - Mens", "MID - Jewelry"]);
    assert.deepEqual(combined.items, [...current.items, ...other.items]);
    assert.deepEqual(combined.scans, [...current.scans, ...other.scans]);
    assert.deepEqual(combined.completedLocations, ["100", "200"]);
    assert.deepEqual(combined.itemNotes, { "1": "Counted once · Rechecked", "2": "MID note" });
    assert.deepEqual(combined.itemImages, { "1": ["md.png", "mid.png"] });
    assert.equal(combined.finalNote, "MD note · MID note");
    assert.deepEqual(combined.mergedAuditIds, ["mid"]);
    assert.deepEqual(combined.categoryScheduledDates, { "MD - Mens": "2026-01-01", "MID - Jewelry": "2026-01-02" });
  } finally {
    await server.close();
  }
});
