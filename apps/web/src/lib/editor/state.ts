import {
  findShortestSectionChain,
  type ClosureDirection,
  type ClosureExceptions,
  type ClosureInput,
  type NetworkBuild,
  type Section,
} from "@deviation/engine";

export const MAX_UNDO_HISTORY = 20;

export type EditorStep = "closures" | "detours" | "alerts" | "signs";

export interface EditorClosure {
  id: string;
  sectionIds: readonly number[];
  startOffset?: number;
  endOffset?: number;
  direction: ClosureDirection;
  label: string;
  startsAt: string | null;
  endsAt: string | null;
  exceptions: ClosureExceptions;
  isDepartmentalRoad: boolean;
}

export interface ClosureDetailsPatch {
  direction?: ClosureDirection;
  startsAt?: string | null;
  endsAt?: string | null;
  startOffset?: number;
  endOffset?: number;
  exceptions?: Partial<ClosureExceptions>;
}

export interface EditorState {
  closures: readonly EditorClosure[];
  selectedClosureId: string | null;
  lastSelectedSectionId: number | null;
  past: ReadonlyArray<readonly EditorClosure[]>;
  future: ReadonlyArray<readonly EditorClosure[]>;
  nextIdSeq: number;
}

export interface StreetSearchHit {
  name: string;
  refRoute: string | null;
  sectionIds: number[];
  totalLengthM: number;
}

const DEFAULT_EXCEPTIONS: ClosureExceptions = {
  riverains: false,
  secours: true,
  bus: false,
  livraisons: false,
};

function normalizeFrenchSearch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function getSectionMap(network: NetworkBuild): Map<number, Section> {
  const map = new Map<number, Section>();
  for (const section of network.sections) {
    map.set(section.id, section);
  }
  return map;
}

export function isDepartmentalRef(refRoute: string | null): boolean {
  if (!refRoute) return false;
  return /^D\s*\d/i.test(refRoute.trim());
}

export function hasDepartmentalRoad(network: NetworkBuild, sectionIds: readonly number[]): boolean {
  const map = getSectionMap(network);
  for (const id of sectionIds) {
    const sec = map.get(id);
    if (sec && isDepartmentalRef(sec.ref_route)) {
      return true;
    }
  }
  return false;
}

export function buildClosureLabel(
  network: NetworkBuild,
  sectionIds: readonly number[],
  fallbackLabel: string,
): string {
  const map = getSectionMap(network);
  const names: string[] = [];
  const seen = new Set<string>();

  for (const id of sectionIds) {
    const sec = map.get(id);
    if (!sec) continue;
    const raw = sec.name ?? sec.ref_route;
    if (raw && !seen.has(raw)) {
      seen.add(raw);
      names.push(raw);
    }
  }

  if (names.length === 0) {
    return fallbackLabel;
  }
  if (names.length <= 2) {
    return names.join(" — ");
  }
  return `${names[0]} → ${names[names.length - 1]}`;
}

export function createEditorState(initialClosures: readonly EditorClosure[] = []): EditorState {
  const first = initialClosures[0];
  const lastSectionId =
    first && first.sectionIds.length > 0
      ? (first.sectionIds[first.sectionIds.length - 1] ?? null)
      : null;

  return {
    closures: [...initialClosures],
    selectedClosureId: first?.id ?? null,
    lastSelectedSectionId: lastSectionId,
    past: [],
    future: [],
    nextIdSeq: initialClosures.length + 1,
  };
}

function pushHistory(
  past: ReadonlyArray<readonly EditorClosure[]>,
  snapshot: readonly EditorClosure[],
): ReadonlyArray<readonly EditorClosure[]> {
  const next = [...past, snapshot];
  if (next.length > MAX_UNDO_HISTORY) {
    return next.slice(next.length - MAX_UNDO_HISTORY);
  }
  return next;
}

export function canUndo(state: EditorState): boolean {
  return state.past.length > 0;
}

export function canRedo(state: EditorState): boolean {
  return state.future.length > 0;
}

/**
 * Click on a street section in closure mode (REQ-EVT-02):
 * - If already part of an existing closure, selects that closure.
 * - Otherwise closes the section as a new closure and pushes to the 20-step undo history.
 */
export function clickSectionClosure(
  state: EditorState,
  network: NetworkBuild,
  sectionId: number,
  fallbackLabel: string,
): EditorState {
  const existing = state.closures.find((c) => c.sectionIds.includes(sectionId));
  if (existing) {
    return {
      ...state,
      selectedClosureId: existing.id,
      lastSelectedSectionId: sectionId,
    };
  }

  const section = network.sections.find((s) => s.id === sectionId);
  if (!section) {
    return state;
  }

  const id = `closure-${state.nextIdSeq}`;
  const nextClosure: EditorClosure = {
    id,
    sectionIds: [sectionId],
    direction: "both",
    label: buildClosureLabel(network, [sectionId], fallbackLabel),
    startsAt: null,
    endsAt: null,
    exceptions: { ...DEFAULT_EXCEPTIONS },
    isDepartmentalRoad: isDepartmentalRef(section.ref_route),
  };

  return {
    closures: [...state.closures, nextClosure],
    selectedClosureId: id,
    lastSelectedSectionId: sectionId,
    past: pushHistory(state.past, state.closures),
    future: [],
    nextIdSeq: state.nextIdSeq + 1,
  };
}

/**
 * Shift-click on a second section extends the active closure along the shortest
 * connecting section chain via `findShortestSectionChain` (REQ-EVT-03).
 */
export function extendClosureToSection(
  state: EditorState,
  network: NetworkBuild,
  targetSectionId: number,
  fallbackLabel: string,
): EditorState {
  const activeClosure =
    state.closures.find((c) => c.id === state.selectedClosureId) ??
    state.closures[state.closures.length - 1];

  const anchorSectionId =
    state.lastSelectedSectionId ??
    (activeClosure && activeClosure.sectionIds.length > 0
      ? activeClosure.sectionIds[activeClosure.sectionIds.length - 1]
      : null);

  if (!activeClosure || anchorSectionId === null || anchorSectionId === undefined) {
    return clickSectionClosure(state, network, targetSectionId, fallbackLabel);
  }

  const chain = findShortestSectionChain(network, anchorSectionId, targetSectionId);
  if (chain.length === 0) {
    return clickSectionClosure(state, network, targetSectionId, fallbackLabel);
  }

  const merged: number[] = [...activeClosure.sectionIds];
  const seen = new Set<number>(merged);
  for (const id of chain) {
    if (!seen.has(id)) {
      seen.add(id);
      merged.push(id);
    }
  }

  if (merged.length === activeClosure.sectionIds.length) {
    return {
      ...state,
      selectedClosureId: activeClosure.id,
      lastSelectedSectionId: targetSectionId,
    };
  }

  const updatedClosure: EditorClosure = {
    ...activeClosure,
    sectionIds: merged,
    label: buildClosureLabel(network, merged, fallbackLabel),
    isDepartmentalRoad: hasDepartmentalRoad(network, merged),
  };

  const nextClosures = state.closures.map((c) => (c.id === activeClosure.id ? updatedClosure : c));

  return {
    closures: nextClosures,
    selectedClosureId: activeClosure.id,
    lastSelectedSectionId: targetSectionId,
    past: pushHistory(state.past, state.closures),
    future: [],
    nextIdSeq: state.nextIdSeq,
  };
}

/**
 * Keyboard street-search addition (REQ-NFR-02): closes all sections of a chosen street.
 */
export function addStreetClosure(
  state: EditorState,
  network: NetworkBuild,
  sectionIds: readonly number[],
  streetLabel: string,
): EditorState {
  if (sectionIds.length === 0) return state;

  const alreadyClosedIds = new Set<number>();
  for (const c of state.closures) {
    for (const sid of c.sectionIds) {
      alreadyClosedIds.add(sid);
    }
  }

  const remaining = sectionIds.filter((sid) => !alreadyClosedIds.has(sid));
  if (remaining.length === 0) {
    const existing = state.closures.find((c) =>
      c.sectionIds.some((sid) => sectionIds.includes(sid)),
    );
    return existing
      ? {
          ...state,
          selectedClosureId: existing.id,
          lastSelectedSectionId: existing.sectionIds[existing.sectionIds.length - 1] ?? null,
        }
      : state;
  }

  const id = `closure-${state.nextIdSeq}`;
  const nextClosure: EditorClosure = {
    id,
    sectionIds: remaining,
    direction: "both",
    label: streetLabel,
    startsAt: null,
    endsAt: null,
    exceptions: { ...DEFAULT_EXCEPTIONS },
    isDepartmentalRoad: hasDepartmentalRoad(network, remaining),
  };

  return {
    closures: [...state.closures, nextClosure],
    selectedClosureId: id,
    lastSelectedSectionId: remaining[remaining.length - 1] ?? null,
    past: pushHistory(state.past, state.closures),
    future: [],
    nextIdSeq: state.nextIdSeq + 1,
  };
}

/**
 * Remove a closure and push to the 20-step undo stack (REQ-EVT-07).
 */
export function removeClosure(state: EditorState, closureId: string): EditorState {
  if (!state.closures.some((c) => c.id === closureId)) {
    return state;
  }

  const nextClosures = state.closures.filter((c) => c.id !== closureId);
  const nextSelected =
    state.selectedClosureId === closureId
      ? (nextClosures[nextClosures.length - 1]?.id ?? null)
      : state.selectedClosureId;

  const selectedObj = nextClosures.find((c) => c.id === nextSelected);
  const nextLastSection =
    selectedObj && selectedObj.sectionIds.length > 0
      ? (selectedObj.sectionIds[selectedObj.sectionIds.length - 1] ?? null)
      : null;

  return {
    closures: nextClosures,
    selectedClosureId: nextSelected,
    lastSelectedSectionId: nextLastSection,
    past: pushHistory(state.past, state.closures),
    future: [],
    nextIdSeq: state.nextIdSeq,
  };
}

export function selectClosure(state: EditorState, closureId: string | null): EditorState {
  if (closureId === null) {
    return { ...state, selectedClosureId: null };
  }
  const found = state.closures.find((c) => c.id === closureId);
  if (!found) return state;
  return {
    ...state,
    selectedClosureId: found.id,
    lastSelectedSectionId: found.sectionIds[found.sectionIds.length - 1] ?? null,
  };
}

/**
 * Undo last map edit (up to 20 steps, REQ-EVT-07).
 */
export function undoEditor(state: EditorState): EditorState {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1]!;
  const nextPast = state.past.slice(0, -1);
  const nextFuture = [state.closures, ...state.future].slice(0, MAX_UNDO_HISTORY);

  const selectedStillExists =
    state.selectedClosureId !== null && previous.some((c) => c.id === state.selectedClosureId);
  const nextSelected = selectedStillExists
    ? state.selectedClosureId
    : (previous[previous.length - 1]?.id ?? null);
  const selectedObj = previous.find((c) => c.id === nextSelected);

  return {
    ...state,
    closures: previous,
    selectedClosureId: nextSelected,
    lastSelectedSectionId:
      selectedObj && selectedObj.sectionIds.length > 0
        ? (selectedObj.sectionIds[selectedObj.sectionIds.length - 1] ?? null)
        : null,
    past: nextPast,
    future: nextFuture,
  };
}

/**
 * Redo previously undone map edit (up to 20 steps, REQ-EVT-07).
 */
export function redoEditor(state: EditorState): EditorState {
  if (state.future.length === 0) return state;
  const next = state.future[0]!;
  const nextFuture = state.future.slice(1);
  const nextPast = pushHistory(state.past, state.closures);

  const selectedStillExists =
    state.selectedClosureId !== null && next.some((c) => c.id === state.selectedClosureId);
  const nextSelected = selectedStillExists
    ? state.selectedClosureId
    : (next[next.length - 1]?.id ?? null);
  const selectedObj = next.find((c) => c.id === nextSelected);

  return {
    ...state,
    closures: next,
    selectedClosureId: nextSelected,
    lastSelectedSectionId:
      selectedObj && selectedObj.sectionIds.length > 0
        ? (selectedObj.sectionIds[selectedObj.sectionIds.length - 1] ?? null)
        : null,
    past: nextPast,
    future: nextFuture,
  };
}

export function toClosureInputs(closures: readonly EditorClosure[]): ClosureInput[] {
  return closures.map((c) => ({
    id: c.id,
    sectionIds: [...c.sectionIds],
    startOffset: c.startOffset ?? 0,
    endOffset: c.endOffset ?? 1,
    direction: c.direction,
    startsAt: c.startsAt,
    endsAt: c.endsAt,
    exceptions: { ...c.exceptions },
  }));
}

/**
 * Updates per-closure details (time window, exceptions, direction, partial offsets; T-16)
 * and records the previous snapshot in the 20-step undo history.
 */
export function updateClosureDetails(
  state: EditorState,
  closureId: string,
  patch: ClosureDetailsPatch,
): EditorState {
  const existing = state.closures.find((c) => c.id === closureId);
  if (!existing) return state;

  const startOffset =
    patch.startOffset !== undefined
      ? Math.max(0, Math.min(0.95, patch.startOffset))
      : (existing.startOffset ?? 0);
  const rawEnd =
    patch.endOffset !== undefined
      ? Math.max(0.05, Math.min(1, patch.endOffset))
      : (existing.endOffset ?? 1);
  const endOffset = Math.max(startOffset + 0.05, Math.min(1, rawEnd));

  const updated: EditorClosure = {
    ...existing,
    direction: patch.direction ?? existing.direction,
    startsAt: patch.startsAt !== undefined ? patch.startsAt : existing.startsAt,
    endsAt: patch.endsAt !== undefined ? patch.endsAt : existing.endsAt,
    startOffset,
    endOffset,
    exceptions: patch.exceptions
      ? { ...existing.exceptions, ...patch.exceptions }
      : existing.exceptions,
  };

  return {
    ...state,
    closures: state.closures.map((c) => (c.id === closureId ? updated : c)),
    past: pushHistory(state.past, state.closures),
    future: [],
  };
}

/**
 * Accent- and case-insensitive search over named Château-Landon streets (REQ-NFR-02).
 */
export function searchCommuneStreets(
  network: NetworkBuild,
  query: string,
  limit = 8,
): StreetSearchHit[] {
  const normQuery = normalizeFrenchSearch(query);
  if (normQuery.length === 0) return [];

  const grouped = new Map<string, StreetSearchHit>();
  for (const section of network.sections) {
    if (!section.inCommune || !section.name) continue;
    const key = section.name;
    let entry = grouped.get(key);
    if (!entry) {
      entry = {
        name: section.name,
        refRoute: section.ref_route,
        sectionIds: [],
        totalLengthM: 0,
      };
      grouped.set(key, entry);
    }
    entry.sectionIds.push(section.id);
    entry.totalLengthM += section.lengthM;
    if (!entry.refRoute && section.ref_route) {
      entry.refRoute = section.ref_route;
    }
  }

  const hits: Array<{ hit: StreetSearchHit; rank: number }> = [];
  for (const hit of grouped.values()) {
    const normName = normalizeFrenchSearch(hit.name);
    const normRef = hit.refRoute ? normalizeFrenchSearch(hit.refRoute) : "";
    if (normName.startsWith(normQuery)) {
      hits.push({ hit, rank: 0 });
    } else if (normName.includes(normQuery)) {
      hits.push({ hit, rank: 1 });
    } else if (normRef && normRef.includes(normQuery)) {
      hits.push({ hit, rank: 2 });
    }
  }

  hits.sort((a, b) => a.rank - b.rank || a.hit.name.localeCompare(b.hit.name, "fr"));
  return hits.slice(0, limit).map((item) => item.hit);
}

/**
 * Pre-loads realistic Château-Landon town-centre closures for the T-12 demo event
 * ("Brocante de printemps": Place du Marché & Rue Charles de Gaulle).
 */
export function createDemoClosures(network: NetworkBuild): EditorClosure[] {
  const targetStreets = ["Place du Marché", "Rue Charles de Gaulle"];
  const closures: EditorClosure[] = [];
  let seq = 1;

  for (const streetName of targetStreets) {
    const matching = network.sections.filter(
      (s) => s.inCommune && s.name !== null && s.name.toLowerCase() === streetName.toLowerCase(),
    );
    if (matching.length === 0) continue;

    const sectionIds = matching.map((s) => s.id);
    closures.push({
      id: `closure-demo-${seq}`,
      sectionIds,
      direction: "both",
      label: matching[0]!.name ?? streetName,
      startsAt: null,
      endsAt: null,
      exceptions: {
        riverains: seq === 1,
        secours: true,
        bus: false,
        livraisons: false,
      },
      isDepartmentalRoad: hasDepartmentalRoad(network, sectionIds),
    });
    seq += 1;
  }

  return closures;
}
