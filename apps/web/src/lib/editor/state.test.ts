import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { NetworkBuild } from "@deviation/engine";
import {
  MAX_UNDO_HISTORY,
  addStreetClosure,
  canRedo,
  canUndo,
  clickSectionClosure,
  createDemoClosures,
  createEditorState,
  extendClosureToSection,
  redoEditor,
  removeClosure,
  searchCommuneStreets,
  toClosureInputs,
  undoEditor,
  updateClosureDetails,
} from "./state.js";

const FIXTURES_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "static",
  "data",
);

const network = JSON.parse(
  fs.readFileSync(path.join(FIXTURES_DIR, "chateau-landon.network.json"), "utf8"),
) as NetworkBuild;

describe("apps/web/src/lib/editor/state", () => {
  it("REQ-EVT-02 selects and closes a clicked street section without mutating previous state", () => {
    const start = createEditorState();
    const target = network.sections.find((s) => s.inCommune && s.name === "Place du Marché");
    expect(target).toBeDefined();

    const next = clickSectionClosure(start, network, target!.id, "Fermeture");
    expect(start.closures).toHaveLength(0);
    expect(next.closures).toHaveLength(1);
    expect(next.closures[0]?.sectionIds).toEqual([target!.id]);
    expect(next.closures[0]?.label).toBe("Place du Marché");
    expect(next.selectedClosureId).toBe(next.closures[0]?.id);

    // Clicking an already-closed section selects it without duplicating
    const again = clickSectionClosure(next, network, target!.id, "Fermeture");
    expect(again.closures).toHaveLength(1);
    expect(again.selectedClosureId).toBe(next.closures[0]?.id);
  });

  it("REQ-EVT-03 extends the active closure along the shortest connecting chain on Shift-click", () => {
    const sections = network.sections.filter(
      (s) => s.inCommune && s.name === "Rue Charles de Gaulle",
    );
    expect(sections.length).toBeGreaterThanOrEqual(2);

    const first = sections[0]!;
    const last = sections[sections.length - 1]!;

    const s1 = clickSectionClosure(createEditorState(), network, first.id, "Fermeture");
    const s2 = extendClosureToSection(s1, network, last.id, "Fermeture");

    expect(s2.closures).toHaveLength(1);
    expect(s2.closures[0]?.sectionIds[0]).toBe(first.id);
    expect(s2.closures[0]?.sectionIds).toContain(last.id);
    expect(s2.closures[0]?.sectionIds.length).toBeGreaterThanOrEqual(2);
    expect(s2.closures[0]?.isDepartmentalRoad).toBe(true);
  });

  it("REQ-EVT-07 supports removing closures and 20-step undo/redo history", () => {
    const communeSections = network.sections.filter((s) => s.inCommune).slice(0, 25);
    expect(communeSections.length).toBe(25);

    let state = createEditorState();
    for (const sec of communeSections) {
      state = clickSectionClosure(state, network, sec.id, "Fermeture");
    }

    expect(state.closures).toHaveLength(25);
    expect(state.past).toHaveLength(MAX_UNDO_HISTORY);
    expect(canUndo(state)).toBe(true);
    expect(canRedo(state)).toBe(false);

    // Undo all 20 recorded steps
    for (let i = 0; i < MAX_UNDO_HISTORY; i++) {
      state = undoEditor(state);
    }
    expect(state.closures).toHaveLength(5);
    expect(canUndo(state)).toBe(false);
    expect(canRedo(state)).toBe(true);

    // Redo 3 steps
    state = redoEditor(redoEditor(redoEditor(state)));
    expect(state.closures).toHaveLength(8);
    expect(canUndo(state)).toBe(true);

    // Removing a closure pushes onto undo and clears redo
    const removedId = state.closures[0]!.id;
    const afterRemove = removeClosure(state, removedId);
    expect(afterRemove.closures).toHaveLength(7);
    expect(canRedo(afterRemove)).toBe(false);

    const restored = undoEditor(afterRemove);
    expect(restored.closures).toHaveLength(8);
    expect(restored.closures.some((c) => c.id === removedId)).toBe(true);
  });

  it("REQ-NFR-02 supports accent-insensitive keyboard street search and demo preset closures", () => {
    const hits = searchCommuneStreets(network, "marche");
    expect(hits.some((h) => h.name === "Place du Marché")).toBe(true);

    const match = hits.find((h) => h.name === "Place du Marché")!;
    const s1 = addStreetClosure(createEditorState(), network, match.sectionIds, match.name);
    expect(s1.closures).toHaveLength(1);
    expect(s1.closures[0]?.label).toBe("Place du Marché");

    const demoClosures = createDemoClosures(network);
    expect(demoClosures.length).toBeGreaterThanOrEqual(2);
    expect(demoClosures.some((c) => c.label === "Place du Marché")).toBe(true);
    expect(demoClosures.some((c) => c.label === "Rue Charles de Gaulle")).toBe(true);

    // T-16: updateClosureDetails supports partial offsets, one-direction & exceptions with undo
    const base = createEditorState(demoClosures);
    const updated = updateClosureDetails(base, demoClosures[0]!.id, {
      direction: "forward",
      startOffset: 0.2,
      endOffset: 0.8,
      exceptions: { bus: true, livraisons: true },
    });
    const inputs = toClosureInputs(updated.closures);
    expect(inputs[0]?.direction).toBe("forward");
    expect(inputs[0]?.startOffset).toBeCloseTo(0.2, 5);
    expect(inputs[0]?.endOffset).toBeCloseTo(0.8, 5);
    expect(inputs[0]?.exceptions?.bus).toBe(true);
    expect(canUndo(updated)).toBe(true);
  });
});
