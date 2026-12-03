import type { GraphraumEdge, GraphraumFlowDirection, GraphraumFlowOptions, GraphraumFlowTrigger } from "./types";

/** Edge flow settings with every field present. */
export interface ResolvedFlowOptions<EdgeAttributes = undefined> {
	readonly density: number;
	readonly depth: 1 | 2;
	readonly direction: GraphraumFlowDirection;
	readonly dotSize: number | "auto";
	readonly maxEdges: number;
	readonly on: GraphraumFlowTrigger;
	readonly speed: number;
	readonly weight: ((edge: Readonly<GraphraumEdge<EdgeAttributes>>) => number | undefined) | undefined;
	readonly weightBy: "evidence" | "none";
}

/** Off by default: a graph draws no flow until a host opts in. */
export function flowDefaults<EdgeAttributes = undefined>(): ResolvedFlowOptions<EdgeAttributes> {
	return {
		density: 5,
		depth: 1,
		direction: "relation",
		dotSize: "auto",
		maxEdges: 400,
		on: "off",
		speed: 0.5,
		weight: undefined,
		weightBy: "none",
	};
}

/** `speed: 1` in CSS pixels per second. */
export const FLOW_PIXELS_PER_SECOND = 60;
/** Dot alpha on the focused node's own edges and on the second ring. */
export const FLOW_ALPHA = { 1: 0.7, 2: 0.35 } as const;
/** Speed of a second ring dot relative to a first ring dot. */
export const FLOW_LEVEL_TWO_SPEED = 0.55;
/** Share of an edge, at each end, over which a dot fades in and out. */
export const FLOW_FADE_FRACTION = 0.2;
/** Smallest dot diameter in CSS pixels for `dotSize: "auto"`. */
export const FLOW_MIN_AUTO_PIXELS = 2;
/** Multipliers `weightBy: "evidence"` applies from a weight of 0 to 1. */
export const FLOW_EVIDENCE_DENSITY = { max: 1.5, min: 0.5 } as const;
export const FLOW_EVIDENCE_SPEED = { max: 1.3, min: 0.7 } as const;
/** The weight of an edge that has none, which leaves its density and speed at 1x. */
export const FLOW_NEUTRAL_WEIGHT = 0.5;

const TRIGGERS: readonly GraphraumFlowTrigger[] = ["both", "hover", "off", "select"];
const DIRECTIONS: readonly GraphraumFlowDirection[] = ["inward", "outward", "relation"];

function fail(name: string, expectation: string, value: unknown): never {
	throw new Error(`Flow option ${name} must be ${expectation}; received ${String(value)}.`);
}

function assertRange(name: string, value: unknown, low: number, high: number, whole: boolean): asserts value is number {
	const valid = typeof value === "number" && Number.isFinite(value) && value >= low && value <= high;
	if (!valid || (whole && !Number.isInteger(value))) {
		const kind = whole ? "a whole number" : "a number";
		fail(name, `${kind} from ${low} to ${high}`, value);
	}
}

/**
 * Validates `options` and merges them onto `base`; `false` turns the flow off and keeps the rest.
 * Throws an actionable error for invalid values, before anything changes.
 */
export function resolveFlowOptions<EdgeAttributes = undefined>(
	options: GraphraumFlowOptions<EdgeAttributes> | false,
	base: ResolvedFlowOptions<EdgeAttributes> = flowDefaults(),
): ResolvedFlowOptions<EdgeAttributes> {
	if (options === false) return { ...base, on: "off" };
	const resolved = {
		...base,
		...Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined)),
	};
	if (!TRIGGERS.includes(resolved.on)) fail("on", `one of ${TRIGGERS.join(", ")}`, resolved.on);
	if (resolved.depth !== 1 && resolved.depth !== 2) fail("depth", "1 or 2", resolved.depth);
	if (!DIRECTIONS.includes(resolved.direction))
		fail("direction", `one of ${DIRECTIONS.join(", ")}`, resolved.direction);
	assertRange("speed", resolved.speed, Number.MIN_VALUE, 10, false);
	assertRange("density", resolved.density, 1, 32, true);
	if (resolved.dotSize !== "auto") assertRange("dotSize", resolved.dotSize, Number.MIN_VALUE, 64, false);
	if (resolved.weightBy !== "none" && resolved.weightBy !== "evidence") {
		fail("weightBy", "none or evidence", resolved.weightBy);
	}
	if (resolved.weight !== undefined && typeof resolved.weight !== "function") {
		fail("weight", "a function", resolved.weight);
	}
	assertRange("maxEdges", resolved.maxEdges, 1, 5000, true);
	return resolved;
}

/** One edge the flow animates. */
export interface FlowEdge {
	edgeIndex: number;
	/** 1 for an edge of a focused node, 2 for an edge of one of its neighbours. */
	level: 1 | 2;
	/** Whether dots travel from the compiled target to the compiled source. */
	reversed: boolean;
	/** Evidence weight 0..1, or `FLOW_NEUTRAL_WEIGHT` when the edge has none. */
	weight: number;
}

export interface FlowSelectionInput {
	direction: GraphraumFlowDirection;
	/** Compiled node index pairs (source, target) per edge. */
	edgeNodeIndices: ArrayLike<number>;
	/** Compiled node indices that flow for a hover, depth 1. */
	hover: readonly number[];
	/** Edge indices touching each compiled node index. */
	incidentEdgeIndices: readonly (readonly number[])[];
	maxEdges: number;
	/** Compiled node indices that flow for a selection, to `selectDepth`. */
	select: readonly number[];
	selectDepth: 1 | 2;
	/** An edge's weight, or `undefined` when it has none. Only read with `weightBy: "evidence"`. */
	weightOf?: (edgeIndex: number) => number | undefined;
}

/** An edge on its way to the cut: how far from the focus, and which end is nearer to it (-1: neither). */
interface Reach {
	level: 1 | 2;
	near: number;
}

/** Candidates collected for the second ring before the cut, a multiple of `maxEdges` so a hub stays cheap. */
const SECOND_RING_CANDIDATE_FACTOR = 8;

/**
 * Edges within `depth` of the `anchors`. Ring 1 is every edge touching an anchor; ring 2 every other
 * edge touching a node that ring 1 reached. `near` is the end closer to the anchors, or -1 when both
 * ends are equally close, which no direction can tell apart.
 */
function collectReach(
	anchors: readonly number[],
	depth: 1 | 2,
	input: Pick<FlowSelectionInput, "edgeNodeIndices" | "incidentEdgeIndices" | "maxEdges">,
	into: Map<number, Reach>,
) {
	const anchorSet = new Set(anchors);
	const neighbours = new Set<number>();
	const endsOf = (edgeIndex: number) =>
		[input.edgeNodeIndices[edgeIndex * 2] ?? -1, input.edgeNodeIndices[edgeIndex * 2 + 1] ?? -1] as const;
	const keep = (edgeIndex: number, reach: Reach) => {
		const known = into.get(edgeIndex);
		if (!known || reach.level < known.level) into.set(edgeIndex, reach);
	};
	for (const anchor of anchorSet) {
		for (const edgeIndex of input.incidentEdgeIndices[anchor] ?? []) {
			const [source, target] = endsOf(edgeIndex);
			const sourceFocused = anchorSet.has(source);
			const targetFocused = anchorSet.has(target);
			keep(edgeIndex, { level: 1, near: sourceFocused === targetFocused ? -1 : sourceFocused ? source : target });
			if (!sourceFocused) neighbours.add(source);
			if (!targetFocused) neighbours.add(target);
		}
	}
	if (depth < 2) return;
	const limit = input.maxEdges * SECOND_RING_CANDIDATE_FACTOR;
	let gathered = 0;
	for (const neighbour of neighbours) {
		for (const edgeIndex of input.incidentEdgeIndices[neighbour] ?? []) {
			if (gathered >= limit) return;
			const [source, target] = endsOf(edgeIndex);
			if (anchorSet.has(source) || anchorSet.has(target)) continue;
			const sourceNear = neighbours.has(source);
			const targetNear = neighbours.has(target);
			keep(edgeIndex, { level: 2, near: sourceNear === targetNear ? -1 : sourceNear ? source : target });
			gathered += 1;
		}
	}
}

/** Whether dots on an edge with the given nearest end run from the compiled target to its source. */
function isReversed(direction: GraphraumFlowDirection, near: number, source: number): boolean {
	if (direction === "relation" || near < 0) return false;
	const startsAtSource = near === source;
	return direction === "outward" ? !startsAtSource : startsAtSource;
}

function clampWeight(weight: number | undefined): number {
	return weight === undefined || !Number.isFinite(weight) ? FLOW_NEUTRAL_WEIGHT : Math.min(1, Math.max(0, weight));
}

/**
 * The edges that animate for the current focus, at most `maxEdges`, nearest ring first and then, with
 * a `weightOf`, heaviest first; ties break by edge index so the cut is stable. A hover reaches ring 1,
 * a selection `selectDepth` rings; an edge both reach keeps its nearer ring.
 */
export function selectFlowEdges(input: FlowSelectionInput): FlowEdge[] {
	const reach = new Map<number, Reach>();
	if (input.hover.length > 0) collectReach(input.hover, 1, input, reach);
	if (input.select.length > 0) collectReach(input.select, input.selectDepth, input, reach);
	const edges = [...reach].map(([edgeIndex, { level, near }]) => ({
		edgeIndex,
		level,
		reversed: isReversed(input.direction, near, input.edgeNodeIndices[edgeIndex * 2] ?? -1),
		weight: clampWeight(input.weightOf?.(edgeIndex)),
	}));
	const byWeight = input.weightOf !== undefined;
	edges.sort((a, b) => a.level - b.level || (byWeight ? b.weight - a.weight : 0) || a.edgeIndex - b.edgeIndex);
	return edges.slice(0, input.maxEdges);
}

/** The smallest piece of a segment the flow needs: the ends and trims the shader would apply. */
export interface FlowSegment {
	trimEnd: number;
	trimStart: number;
	x1: number;
	x2: number;
	y1: number;
	y2: number;
	z1: number;
	z2: number;
}

/** A path the dots follow: xyz points and the distance from the first point to each. */
export interface FlowPolyline {
	/** Distance from the first point to point `i`; the last entry is the total length. */
	cumulative: Float32Array;
	/** `x, y, z` per point. */
	points: Float32Array;
}

/** Shortest path the flow animates, in world units; shorter ones sit under their nodes. */
const MIN_FLOW_LENGTH = 1e-6;

/**
 * The edge's drawn path as one polyline. Segments chain from the first to the last; `trimStart` of the
 * first and `trimEnd` of the last are taken off along the path, as the 3D shader trims them on
 * screen. Null when nothing is left. `reversed` runs it from the last point to the first.
 */
export function flowPolyline(segments: readonly FlowSegment[], reversed: boolean): FlowPolyline | null {
	const first = segments[0];
	const last = segments.at(-1);
	if (!first || !last) return null;
	const raw: number[] = [first.x1, first.y1, first.z1];
	const rawLength: number[] = [0];
	for (const segment of segments) {
		const previous = rawLength.at(-1) ?? 0;
		raw.push(segment.x2, segment.y2, segment.z2);
		rawLength.push(previous + Math.hypot(segment.x2 - segment.x1, segment.y2 - segment.y1, segment.z2 - segment.z1));
	}
	const total = rawLength.at(-1) ?? 0;
	const from = first.trimStart;
	const to = total - last.trimEnd;
	if (!(to - from > MIN_FLOW_LENGTH)) return null;
	const at = (distance: number): [number, number, number] => {
		let index = 1;
		while (index < rawLength.length - 1 && (rawLength[index] ?? 0) < distance) index += 1;
		const start = rawLength[index - 1] ?? 0;
		const span = (rawLength[index] ?? 0) - start;
		const t = span > 0 ? (distance - start) / span : 0;
		const point = (offset: number) =>
			(raw[(index - 1) * 3 + offset] ?? 0) * (1 - t) + (raw[index * 3 + offset] ?? 0) * t;
		return [point(0), point(1), point(2)];
	};
	const kept: { distance: number; xyz: [number, number, number] }[] = [{ distance: from, xyz: at(from) }];
	for (let index = 1; index < rawLength.length - 1; index += 1) {
		const distance = rawLength[index] ?? 0;
		if (distance > from && distance < to) {
			kept.push({ distance, xyz: [raw[index * 3] ?? 0, raw[index * 3 + 1] ?? 0, raw[index * 3 + 2] ?? 0] });
		}
	}
	kept.push({ distance: to, xyz: at(to) });
	const ordered = reversed ? kept.reverse() : kept;
	const points = new Float32Array(ordered.length * 3);
	const cumulative = new Float32Array(ordered.length);
	for (const [index, { distance, xyz }] of ordered.entries()) {
		points.set(xyz, index * 3);
		cumulative[index] = reversed ? to - distance : distance - from;
	}
	return { cumulative, points };
}

/**
 * Reference for the vertex shader: the point `distance` along a polyline from its first point, held
 * at the ends. The texel layout is the shader's: `x, y, z` and the distance so far, per point.
 */
export function flowPointAt(
	texels: ArrayLike<number>,
	start: number,
	count: number,
	distance: number,
): [number, number, number] {
	const texel = (index: number, channel: number) => texels[(start + index) * 4 + channel] ?? 0;
	let index = 1;
	while (index < count - 1 && texel(index, 3) < distance) index += 1;
	const from = texel(index - 1, 3);
	const span = texel(index, 3) - from;
	const t = span > 0 ? Math.min(1, Math.max(0, (distance - from) / span)) : 0;
	return [0, 1, 2].map((channel) => texel(index - 1, channel) * (1 - t) + texel(index, channel) * t) as [
		number,
		number,
		number,
	];
}

function smoothstep(low: number, high: number, value: number): number {
	const t = Math.min(1, Math.max(0, (value - low) / (high - low)));
	return t * t * (3 - 2 * t);
}

/** Reference for the shader's fade: 0 at both ends of the edge, 1 from the first fifth to the last fifth. */
export function flowFade(progress: number): number {
	return smoothstep(0, FLOW_FADE_FRACTION, progress) * smoothstep(0, FLOW_FADE_FRACTION, 1 - progress);
}

/**
 * Reference for the shader's position: how far along its edge a dot is, 0..1, after the clock has
 * advanced the dots by `travelled` world units at speed factor `speedFactor`.
 */
export function flowProgress(phase: number, length: number, travelled: number, speedFactor: number): number {
	const along = phase * length + travelled * speedFactor;
	return (((along % length) + length) % length) / length;
}

/** Dots per edge, from the density and the edge's weight. */
export function flowDotCount(options: Pick<ResolvedFlowOptions, "density" | "weightBy">, weight: number): number {
	if (options.weightBy !== "evidence") return options.density;
	const { max, min } = FLOW_EVIDENCE_DENSITY;
	return Math.max(1, Math.round(options.density * (min + (max - min) * weight)));
}

/** Speed factor of an edge's dots: its ring and, with evidence weighting, its weight. */
export function flowSpeedFactor(options: Pick<ResolvedFlowOptions, "weightBy">, level: 1 | 2, weight: number): number {
	const { max, min } = FLOW_EVIDENCE_SPEED;
	const evidence = options.weightBy === "evidence" ? min + (max - min) * weight : 1;
	return evidence * (level === 2 ? FLOW_LEVEL_TWO_SPEED : 1);
}

/** Where on a dot starts: evenly spaced, offset per edge so edges do not pulse in step. Static when `still`. */
export function flowPhase(edgeIndex: number, dot: number, dots: number, still: boolean): number {
	const offset = still ? 0.5 : (Math.imul(edgeIndex + 1, 0x9e3779b1) >>> 0) / 2 ** 32;
	return (dot + offset) / dots;
}

/** Dot diameter in world units for `dotSize: "auto"`: twice the edge's drawn width. */
export function autoDotWorldSize(edgeWidth: number): number {
	return 2 * edgeWidth;
}

/** The world size of a dot at `worldPerPixel`, as the shader computes it. */
export function flowDotWorldSize(dotSize: number | "auto", edgeWidth: number, worldPerPixel: number): number {
	if (dotSize !== "auto") return dotSize * worldPerPixel;
	return Math.max(autoDotWorldSize(edgeWidth), FLOW_MIN_AUTO_PIXELS * worldPerPixel);
}
