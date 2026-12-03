import { describe, expect, test } from "vitest";

import {
	autoDotWorldSize,
	FLOW_ALPHA,
	FLOW_LEVEL_TWO_SPEED,
	flowDefaults,
	flowDotCount,
	flowDotWorldSize,
	flowFade,
	flowPhase,
	flowPointAt,
	flowPolyline,
	flowProgress,
	flowSpeedFactor,
	resolveFlowOptions,
	selectFlowEdges,
} from "./edge-flow";

/**
 * Nodes 0..5. Edges, as [source, target]:
 *   0: 0 -> 1   1: 2 -> 0   2: 0 -> 3   (the hub's own edges)
 *   3: 1 -> 4   4: 2 -> 3   5: 4 -> 5   (3 reaches one step out, 4 joins two neighbours, 5 is two steps out)
 */
const EDGES: readonly (readonly [number, number])[] = [
	[0, 1],
	[2, 0],
	[0, 3],
	[1, 4],
	[2, 3],
	[4, 5],
];
const edgeNodeIndices = Uint32Array.from(EDGES.flat());
const incidentEdgeIndices: number[][] = Array.from({ length: 6 }, () => []);
for (const [edge, [source, target]] of EDGES.entries()) {
	incidentEdgeIndices[source]?.push(edge);
	if (target !== source) incidentEdgeIndices[target]?.push(edge);
}

const base = {
	direction: "relation" as const,
	edgeNodeIndices,
	hover: [] as number[],
	incidentEdgeIndices,
	maxEdges: 400,
	select: [] as number[],
	selectDepth: 1 as const,
};

const indices = (edges: ReturnType<typeof selectFlowEdges>) => edges.map(({ edgeIndex }) => edgeIndex);

describe("resolveFlowOptions", () => {
	test("is off by default, with the documented values", () => {
		expect(flowDefaults()).toEqual({
			density: 5,
			depth: 1,
			direction: "relation",
			dotSize: "auto",
			maxEdges: 400,
			on: "off",
			speed: 0.5,
			weight: undefined,
			weightBy: "none",
		});
		expect(resolveFlowOptions({}).on).toBe("off");
	});

	test("merges onto the previous options and false turns the flow off", () => {
		const first = resolveFlowOptions({ density: 8, on: "both" });
		const second = resolveFlowOptions({ depth: 2 }, first);
		expect(second).toMatchObject({ density: 8, depth: 2, on: "both" });
		expect(resolveFlowOptions(false, second)).toMatchObject({ density: 8, on: "off" });
	});

	test("ignores undefined fields", () => {
		expect(resolveFlowOptions({ density: undefined, on: "hover" }).density).toBe(5);
	});

	test.each([
		[{ on: "always" }, /on must be one of/],
		[{ depth: 3 }, /depth must be 1 or 2/],
		[{ direction: "sideways" }, /direction must be one of/],
		[{ speed: 0 }, /speed must be a number/],
		[{ speed: 11 }, /speed must be a number/],
		[{ density: 0 }, /density must be a whole number/],
		[{ density: 2.5 }, /density must be a whole number/],
		[{ density: 33 }, /density must be a whole number/],
		[{ dotSize: 0 }, /dotSize must be a number/],
		[{ dotSize: 65 }, /dotSize must be a number/],
		[{ dotSize: "big" }, /dotSize must be a number/],
		[{ weightBy: "count" }, /weightBy must be none or evidence/],
		[{ weight: 3 }, /weight must be a function/],
		[{ maxEdges: 0 }, /maxEdges must be a whole number/],
		[{ maxEdges: 5001 }, /maxEdges must be a whole number/],
	])("rejects %j", (options, message) => {
		expect(() => resolveFlowOptions(options as never)).toThrow(message);
	});
});

describe("selectFlowEdges", () => {
	test("a hover reaches the node's own edges only, whatever the selection depth", () => {
		const edges = selectFlowEdges({ ...base, hover: [0], selectDepth: 2 });
		expect(indices(edges)).toEqual([0, 1, 2]);
		expect(edges.every(({ level }) => level === 1)).toBe(true);
	});

	test("a depth 1 selection reaches the node's own edges", () => {
		expect(indices(selectFlowEdges({ ...base, select: [0] }))).toEqual([0, 1, 2]);
	});

	test("a depth 2 selection adds the edges of the neighbours, as the second ring", () => {
		const edges = selectFlowEdges({ ...base, select: [0], selectDepth: 2 });
		expect(edges.map(({ edgeIndex, level }) => [edgeIndex, level])).toEqual([
			[0, 1],
			[1, 1],
			[2, 1],
			[3, 2],
			[4, 2],
		]);
	});

	test("an edge that a hover and a selection both reach keeps its nearer ring", () => {
		const edges = selectFlowEdges({ ...base, hover: [1], select: [0], selectDepth: 2 });
		expect(Object.fromEntries(edges.map(({ edgeIndex, level }) => [edgeIndex, level]))).toEqual({
			0: 1,
			1: 1,
			2: 1,
			3: 1,
			4: 2,
		});
	});

	test("with several selected nodes the rings grow from each", () => {
		expect(indices(selectFlowEdges({ ...base, select: [0, 4] }))).toEqual([0, 1, 2, 3, 5]);
	});

	test("nothing in focus selects nothing", () => {
		expect(selectFlowEdges(base)).toEqual([]);
	});

	describe("direction", () => {
		const reversed = (direction: "inward" | "outward" | "relation", extra: Partial<typeof base> = {}) =>
			Object.fromEntries(
				selectFlowEdges({ ...base, direction, select: [0], selectDepth: 2, ...extra }).map(
					({ edgeIndex, reversed: value }) => [edgeIndex, value],
				),
			);

		test("relation keeps source to target on every edge", () => {
			expect(Object.values(reversed("relation")).every((value) => value === false)).toBe(true);
		});

		test("outward runs away from the focus, so edges that end at it run backwards", () => {
			// Edge 1 is 2 -> 0 and ends at the focus; outward means 0 -> 2, the reverse.
			expect(reversed("outward")).toMatchObject({ 0: false, 1: true, 2: false });
			// Edge 3 is 1 -> 4: 1 is the neighbour, so it already runs outward.
			expect(reversed("outward")[3]).toBe(false);
		});

		test("inward runs toward the focus", () => {
			expect(reversed("inward")).toMatchObject({ 0: true, 1: false, 2: true });
			expect(reversed("inward")[3]).toBe(true);
		});

		test("an edge between two nodes equally far from the focus keeps the relation direction", () => {
			// Edge 4 joins neighbours 2 and 3.
			expect(reversed("outward")[4]).toBe(false);
			expect(reversed("inward")[4]).toBe(false);
		});

		test("an edge between two focused nodes keeps the relation direction", () => {
			const edges = selectFlowEdges({ ...base, direction: "outward", select: [0, 1] });
			expect(edges.find(({ edgeIndex }) => edgeIndex === 0)?.reversed).toBe(false);
		});
	});

	describe("maxEdges", () => {
		test("keeps the first ring before the second", () => {
			const edges = selectFlowEdges({ ...base, maxEdges: 3, select: [0], selectDepth: 2 });
			expect(indices(edges)).toEqual([0, 1, 2]);
		});

		test("cuts the second ring by edge index without weights", () => {
			const edges = selectFlowEdges({ ...base, maxEdges: 4, select: [0], selectDepth: 2 });
			expect(indices(edges)).toEqual([0, 1, 2, 3]);
		});

		test("cuts by weight, heaviest first, with weights", () => {
			const weights = [0.1, 0.9, 0.5, 0.2, 0.8, 0];
			const edges = selectFlowEdges({
				...base,
				maxEdges: 4,
				select: [0],
				selectDepth: 2,
				weightOf: (edgeIndex) => weights[edgeIndex],
			});
			expect(indices(edges)).toEqual([1, 2, 0, 4]);
		});

		test("stays bounded on a hub with many second ring edges", () => {
			const hub = 1_000;
			const edgeCount = hub * 50;
			const nodes = new Uint32Array(edgeCount * 2);
			const incident: number[][] = Array.from({ length: hub + 2 }, () => []);
			// Node 0 -> node 1; node 1 -> `edgeCount - 1` other nodes' ids cycling, all second ring.
			nodes.set([0, 1], 0);
			incident[0]?.push(0);
			incident[1]?.push(0);
			for (let edge = 1; edge < edgeCount; edge += 1) {
				const other = 2 + (edge % hub);
				nodes.set([1, other], edge * 2);
				incident[1]?.push(edge);
				incident[other]?.push(edge);
			}
			const edges = selectFlowEdges({
				...base,
				edgeNodeIndices: nodes,
				incidentEdgeIndices: incident,
				maxEdges: 10,
				select: [0],
				selectDepth: 2,
			});
			expect(edges).toHaveLength(10);
			expect(edges[0]).toMatchObject({ edgeIndex: 0, level: 1 });
		});
	});

	test("an edge without a weight is neutral, and weights are clamped to 0..1", () => {
		const edges = selectFlowEdges({
			...base,
			select: [0],
			weightOf: (edgeIndex) => [undefined, 7, Number.NaN][edgeIndex],
		});
		expect(edges.map(({ weight }) => weight).sort()).toEqual([0.5, 0.5, 1]);
	});
});

describe("evidence weighting", () => {
	const evidence = { density: 10, weightBy: "evidence" } as const;

	test("scales the dot count from 0.5x to 1.5x", () => {
		expect(flowDotCount(evidence, 0)).toBe(5);
		expect(flowDotCount(evidence, 0.5)).toBe(10);
		expect(flowDotCount(evidence, 1)).toBe(15);
	});

	test("scales the speed from 0.7x to 1.3x and the second ring slower again", () => {
		expect(flowSpeedFactor(evidence, 1, 0)).toBeCloseTo(0.7, 10);
		expect(flowSpeedFactor(evidence, 1, 0.5)).toBeCloseTo(1, 10);
		expect(flowSpeedFactor(evidence, 1, 1)).toBeCloseTo(1.3, 10);
		expect(flowSpeedFactor(evidence, 2, 0.5)).toBeCloseTo(FLOW_LEVEL_TWO_SPEED, 10);
	});

	test("leaves the density and speed alone without it", () => {
		const none = { density: 10, weightBy: "none" } as const;
		expect(flowDotCount(none, 1)).toBe(10);
		expect(flowSpeedFactor(none, 1, 1)).toBe(1);
		expect(flowSpeedFactor(none, 2, 1)).toBe(FLOW_LEVEL_TWO_SPEED);
	});

	test("never drops below one dot", () => {
		expect(flowDotCount({ density: 1, weightBy: "evidence" }, 0)).toBe(1);
	});
});

describe("dots", () => {
	test("the second ring is fainter than the first", () => {
		expect(FLOW_ALPHA).toEqual({ 1: 0.7, 2: 0.35 });
	});

	test("auto size is twice the edge width, at least 2 pixels", () => {
		expect(autoDotWorldSize(1.5)).toBe(3);
		expect(flowDotWorldSize("auto", 1.5, 0.5)).toBe(3);
		// Zoomed out: 1 world unit per pixel, so 3 units are 3 pixels.
		expect(flowDotWorldSize("auto", 0.2, 1)).toBe(2);
		expect(flowDotWorldSize("auto", 1.5, 4)).toBe(8);
	});

	test("a number is CSS pixels", () => {
		expect(flowDotWorldSize(6, 1.5, 0.5)).toBe(3);
		expect(flowDotWorldSize(6, 1.5, 2)).toBe(12);
	});

	test("under reduced motion the dots sit evenly spaced and at no end of the edge", () => {
		const phases = Array.from({ length: 4 }, (_, dot) => flowPhase(7, dot, 4, true));
		expect(phases).toEqual([0.125, 0.375, 0.625, 0.875]);
		expect(flowPhase(3, 0, 4, true)).toBe(flowPhase(9, 0, 4, true));
	});

	test("animated dots are evenly spaced with an offset that differs per edge", () => {
		const gaps = (edge: number) =>
			Array.from({ length: 5 }, (_, dot) => flowPhase(edge, dot, 5, false)).map((phase, index, all) =>
				index === 0 ? 0 : phase - (all[index - 1] ?? 0),
			);
		expect(
			gaps(1)
				.slice(1)
				.every((gap) => Math.abs(gap - 0.2) < 1e-12),
		).toBe(true);
		expect(flowPhase(1, 0, 5, false)).not.toBe(flowPhase(2, 0, 5, false));
		expect(flowPhase(1, 0, 5, false)).toBeGreaterThanOrEqual(0);
		expect(flowPhase(1, 0, 5, false)).toBeLessThan(0.2);
	});

	test("fades in and out over the first and last fifth", () => {
		expect(flowFade(0)).toBe(0);
		expect(flowFade(1)).toBe(0);
		expect(flowFade(0.2)).toBe(1);
		expect(flowFade(0.8)).toBe(1);
		expect(flowFade(0.5)).toBe(1);
		expect(flowFade(0.1)).toBeCloseTo(0.5, 10);
		expect(flowFade(0.9)).toBeCloseTo(0.5, 10);
	});

	test("travels forward and wraps", () => {
		expect(flowProgress(0.25, 100, 0, 1)).toBeCloseTo(0.25, 10);
		expect(flowProgress(0.25, 100, 50, 1)).toBeCloseTo(0.75, 10);
		expect(flowProgress(0.25, 100, 100, 1)).toBeCloseTo(0.25, 10);
		// A slower dot covers less of the same clock.
		expect(flowProgress(0, 100, 50, 0.5)).toBeCloseTo(0.25, 10);
	});
});

const segment = (x1: number, y1: number, x2: number, y2: number, trimStart = 0, trimEnd = 0) => ({
	trimEnd,
	trimStart,
	x1,
	x2,
	y1,
	y2,
	z1: 0,
	z2: 0,
});

describe("flowPolyline", () => {
	test("a straight edge is its two ends", () => {
		const line = flowPolyline([segment(0, 0, 10, 0)], false);
		expect(Array.from(line?.points ?? [])).toEqual([0, 0, 0, 10, 0, 0]);
		expect(Array.from(line?.cumulative ?? [])).toEqual([0, 10]);
	});

	test("a curve is every segment in a row, and its length is the sum", () => {
		const line = flowPolyline([segment(0, 0, 3, 4), segment(3, 4, 3, 10), segment(3, 10, 0, 14)], false);
		expect(Array.from(line?.cumulative ?? [])).toEqual([0, 5, 11, 16]);
	});

	test("reversed runs from the last point to the first, with distances from the new start", () => {
		const line = flowPolyline([segment(0, 0, 3, 4), segment(3, 4, 3, 10)], true);
		expect(Array.from(line?.points ?? [])).toEqual([3, 10, 0, 3, 4, 0, 0, 0, 0]);
		expect(Array.from(line?.cumulative ?? [])).toEqual([0, 6, 11]);
	});

	test("takes the end trims off along the path, which a node's radius needs in 3D", () => {
		const line = flowPolyline([segment(0, 0, 10, 0, 2, 0), segment(10, 0, 10, 10, 0, 3)], false);
		expect(Array.from(line?.points ?? [])).toEqual([2, 0, 0, 10, 0, 0, 10, 7, 0]);
		expect(Array.from(line?.cumulative ?? [])).toEqual([0, 8, 15]);
	});

	test("trims cut through a point in the middle of a segment", () => {
		const line = flowPolyline([segment(0, 0, 10, 0, 4, 4)], false);
		expect(Array.from(line?.points ?? [])).toEqual([4, 0, 0, 6, 0, 0]);
	});

	test("an edge whose trims meet has no path", () => {
		expect(flowPolyline([segment(0, 0, 10, 0, 5, 5)], false)).toBeNull();
		expect(flowPolyline([segment(0, 0, 10, 0, 6, 6)], false)).toBeNull();
		expect(flowPolyline([], false)).toBeNull();
	});

	test("the reference position walks the polyline and holds at the ends", () => {
		const line = flowPolyline([segment(0, 0, 10, 0), segment(10, 0, 10, 10)], false);
		const texels = new Float32Array(line ? line.cumulative.length * 4 : 0);
		for (const [index, distance] of (line?.cumulative ?? []).entries()) {
			texels.set([line?.points[index * 3] ?? 0, line?.points[index * 3 + 1] ?? 0, 0, distance], index * 4);
		}
		expect(flowPointAt(texels, 0, 3, 0)).toEqual([0, 0, 0]);
		expect(flowPointAt(texels, 0, 3, 5)).toEqual([5, 0, 0]);
		expect(flowPointAt(texels, 0, 3, 10)).toEqual([10, 0, 0]);
		expect(flowPointAt(texels, 0, 3, 15)).toEqual([10, 5, 0]);
		expect(flowPointAt(texels, 0, 3, 99)).toEqual([10, 10, 0]);
	});
});
