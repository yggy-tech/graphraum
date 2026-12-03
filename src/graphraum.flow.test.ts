import type { InstancedMesh, Object3D, Scene } from "three";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("three", async (importOriginal) => {
	const actual = await importOriginal<typeof import("three")>();
	const { FakeWebGLRenderer } = await import("./test-support/fake-webgl");
	return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

import type { Graphraum } from "./graphraum";
import { createGraph, destroyGraphs } from "./test-support/edge-harness";
import { installFakeBrowserGlobals } from "./test-support/fake-webgl";
import type { GraphraumData, GraphraumFlowOptions, GraphraumOptions } from "./types";

let frames: Array<(time: number) => void> = [];
let now = 0;

beforeEach(() => {
	frames = [];
	now = 0;
	installFakeBrowserGlobals((name, value) => vi.stubGlobal(name, value));
	vi.stubGlobal("requestAnimationFrame", (callback: (time: number) => void) => frames.push(callback));
	vi.stubGlobal("cancelAnimationFrame", () => undefined);
	vi.spyOn(performance, "now").mockImplementation(() => now);
	vi.stubGlobal("window", { devicePixelRatio: 1, matchMedia: undefined });
});
afterEach(() => {
	destroyGraphs();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

/** Runs the animation frame that is pending, if any, at `time`; returns whether another one is pending. */
function runFrame(time: number): boolean {
	now = time;
	const pending = frames;
	frames = [];
	for (const callback of pending) callback(time);
	return frames.length > 0;
}

/** Hub `a` with an edge to `b`, one from `c`, a curved one to `d`; `b` goes on to `e`. */
const data: GraphraumData = {
	edges: [
		{ id: "a-b", source: "a", target: "b", weight: 0.9 },
		{ id: "c-a", source: "c", target: "a", weight: 0.1 },
		{ id: "a-d", path: "quadratic", source: "a", target: "d" },
		{ id: "b-e", source: "b", target: "e" },
	],
	nodes: [
		{ id: "a", position: { x: 0, y: 0, z: 0 }, size: 4 },
		{ id: "b", position: { x: 100, y: 0, z: 0 }, size: 4 },
		{ id: "c", position: { x: -100, y: 0, z: 0 }, size: 4 },
		{ id: "d", position: { x: 0, y: 100, z: 20 }, size: 4 },
		{ id: "e", position: { x: 200, y: 50, z: 0 }, size: 4 },
	],
};

function setup(flow: GraphraumFlowOptions | undefined, options: GraphraumOptions = {}) {
	const graph = createGraph({ flow, ...options });
	graph.setData(data);
	runFrame(0);
	return graph;
}

function sceneOf(graph: Graphraum) {
	return Reflect.get(graph, "scene") as Scene;
}

function flowMeshOf(graph: Graphraum): InstancedMesh | undefined {
	return sceneOf(graph).children.find((child: Object3D) => child.name === "graphraum-flow") as
		| InstancedMesh
		| undefined;
}

function clockOf(graph: Graphraum): number {
	const material = flowMeshOf(graph)?.material as unknown as
		| { uniforms: Record<string, { value: number }> }
		| undefined;
	return material?.uniforms.flowClock?.value ?? Number.NaN;
}

describe("edge flow in the frame loop", () => {
	test("is off by default: a selection adds no draw call and no animation frame", () => {
		const graph = setup(undefined);
		const baseline = sceneOf(graph).children.length;
		graph.setSelection(["a"]);
		expect(runFrame(16)).toBe(false);
		expect(sceneOf(graph).children).toHaveLength(baseline);
		expect(graph.getDiagnostics()).toMatchObject({ flowDots: 0, flowEdges: 0 });
	});

	test("with a trigger but nothing in focus it adds no draw call and no animation frame", () => {
		const graph = setup({ on: "both" });
		expect(flowMeshOf(graph)).toBeUndefined();
		expect(runFrame(16)).toBe(false);
	});

	test("a selection starts one extra instanced draw and keeps the frame loop running", () => {
		const graph = setup({ density: 4, on: "select" });
		const baseline = sceneOf(graph).children.length;
		graph.setSelection(["a"]);
		expect(runFrame(16)).toBe(true);
		const mesh = flowMeshOf(graph);
		expect(sceneOf(graph).children).toHaveLength(baseline + 1);
		// a has three edges, four dots each, in one draw.
		expect(mesh?.count).toBe(12);
		expect(graph.getDiagnostics()).toMatchObject({ flowDots: 12, flowEdges: 3 });
	});

	test("clearing the selection takes the draw out and ends the frame loop", () => {
		const graph = setup({ on: "select" });
		const baseline = sceneOf(graph).children.length;
		graph.setSelection(["a"]);
		runFrame(16);
		graph.setSelection([]);
		runFrame(32);
		expect(sceneOf(graph).children).toHaveLength(baseline);
		expect(graph.getDiagnostics().flowDots).toBe(0);
		expect(runFrame(48)).toBe(false);
	});

	test("advances one clock while it runs, in proportion to the time between frames", () => {
		const graph = setup({ on: "select", speed: 1 });
		graph.setSelection(["a"]);
		runFrame(16);
		const start = clockOf(graph);
		runFrame(66);
		const first = clockOf(graph);
		runFrame(116);
		const second = clockOf(graph);
		const perStep = (50 / 1000) * 60 * graph.getWorldUnitsPerPixel();
		expect(first - start).toBeCloseTo(perStep, 6);
		expect(second - first).toBeCloseTo(perStep, 6);
	});

	test("a long gap between frames moves the dots by at most a tenth of a second", () => {
		const graph = setup({ on: "select", speed: 1 });
		graph.setSelection(["a"]);
		runFrame(16);
		const start = clockOf(graph);
		runFrame(60_000);
		expect(clockOf(graph) - start).toBeCloseTo(0.1 * 60 * graph.getWorldUnitsPerPixel(), 6);
	});

	test("the trigger decides between hover and selection", () => {
		const diagnosticsFor = (on: "both" | "hover" | "select", hover: boolean, select: boolean) => {
			const graph = setup({ on });
			if (hover) graph.setNodeState("hovered", ["a"]);
			if (select) graph.setSelection(["b"]);
			runFrame(16);
			return graph.getDiagnostics().flowEdges;
		};
		expect(diagnosticsFor("hover", true, true)).toBe(3);
		expect(diagnosticsFor("hover", false, true)).toBe(0);
		expect(diagnosticsFor("select", true, false)).toBe(0);
		expect(diagnosticsFor("select", false, true)).toBe(2);
		expect(diagnosticsFor("both", true, true)).toBe(4);
	});

	test("a hover reaches one ring and a selection `depth` rings", () => {
		const graph = setup({ depth: 2, on: "both" });
		graph.setNodeState("hovered", ["a"]);
		runFrame(16);
		expect(graph.getDiagnostics().flowEdges).toBe(3);
		graph.setNodeState("hovered", []);
		graph.setSelection(["a"]);
		runFrame(32);
		expect(graph.getDiagnostics().flowEdges).toBe(4);
	});

	test("maxEdges caps the animated edges", () => {
		const graph = setup({ maxEdges: 2, on: "select" });
		graph.setSelection(["a"]);
		runFrame(16);
		expect(graph.getDiagnostics().flowEdges).toBe(2);
	});

	test("evidence weighting gives a heavier edge more dots", () => {
		const graph = setup({ density: 10, on: "select", weightBy: "evidence" });
		graph.setSelection(["a"]);
		runFrame(16);
		const layer = Reflect.get(graph, "flowLayer") as { dots: number };
		// a-b 0.9 -> 14, c-a 0.1 -> 6, a-d none -> 10.
		expect(layer.dots).toBe(30);
	});

	test("a weight accessor replaces the edge field", () => {
		const graph = setup({
			density: 10,
			on: "select",
			weight: (edge) => (edge.id === "a-b" ? 0 : undefined),
			weightBy: "evidence",
		});
		graph.setSelection(["a"]);
		runFrame(16);
		expect(graph.getDiagnostics().flowDots).toBe(5 + 10 + 10);
	});
});

describe("edge flow paths", () => {
	function dotPaths(graph: Graphraum) {
		const geometry = flowMeshOf(graph)?.geometry;
		const path = geometry?.getAttribute("instancePath");
		return Array.from({ length: flowMeshOf(graph)?.count ?? 0 }, (_, dot) => ({
			count: path?.getY(dot) ?? 0,
			length: path?.getZ(dot) ?? 0,
		}));
	}

	test("a curved edge is followed along its drawn segments", () => {
		const graph = setup({ density: 1, on: "select" });
		graph.setSelection(["a"]);
		runFrame(16);
		// Two straight edges of two points and the quadratic one of sixteen segments, so seventeen.
		expect(
			dotPaths(graph)
				.map(({ count }) => count)
				.sort((a, b) => a - b),
		).toEqual([2, 2, 17]);
	});

	test("dots follow a moved node", () => {
		const graph = setup({ density: 1, on: "select" });
		graph.setSelection(["a"]);
		runFrame(16);
		const before = dotPaths(graph).map(({ length }) => length);
		graph.updateNodes([{ id: "b", position: { x: 300, y: 0, z: 0 } }]);
		runFrame(32);
		const after = dotPaths(graph).map(({ length }) => length);
		expect(after).not.toEqual(before);
		expect(Math.max(...after)).toBeGreaterThan(Math.max(...before));
	});

	test("an appended edge of the focused node gets dots", () => {
		const graph = setup({ density: 2, on: "select" });
		graph.setSelection(["a"]);
		runFrame(16);
		expect(graph.getDiagnostics().flowDots).toBe(6);
		graph.applyDataPatch({
			addedNodes: [{ id: "f", position: { x: 50, y: -80, z: 0 } }],
			addedEdges: [{ id: "a-f", source: "a", target: "f" }],
		});
		runFrame(32);
		expect(graph.getDiagnostics().flowDots).toBe(8);
	});

	test("a removed edge loses its dots, and replaced data drops the focus", () => {
		const graph = setup({ density: 2, on: "select" });
		graph.setSelection(["a"]);
		runFrame(16);
		graph.applyDataPatch({ removedEdgeIds: ["a-b"] });
		runFrame(32);
		expect(graph.getDiagnostics().flowEdges).toBe(2);
		graph.setData({ edges: [], nodes: [{ id: "z", position: { x: 0, y: 0, z: 0 } }] });
		runFrame(48);
		expect(graph.getDiagnostics().flowDots).toBe(0);
		expect(flowMeshOf(graph)).toBeUndefined();
	});

	test("runs in 3D, with a pixel scale from the camera", () => {
		const graph = setup({ on: "select", speed: 1 }, { mode: "3d" });
		graph.setSelection(["a"]);
		runFrame(16);
		const start = clockOf(graph);
		runFrame(66);
		expect(graph.getDiagnostics().flowEdges).toBe(3);
		const moved = clockOf(graph) - start;
		expect(moved).toBeGreaterThan(0);
		expect(Number.isFinite(moved)).toBe(true);
	});
});

describe("edge flow dots", () => {
	function sizes(graph: Graphraum) {
		const attribute = flowMeshOf(graph)?.geometry.getAttribute("instanceSize");
		return [attribute?.getX(0), attribute?.getY(0)];
	}

	test("auto size is twice the edge width in world units and no fixed pixels", () => {
		const graph = setup({ on: "select" }, { theme: { edgeWidth: 2 } });
		graph.setSelection(["a"]);
		runFrame(16);
		expect(sizes(graph)).toEqual([4, 0]);
	});

	test("a number is a size in pixels", () => {
		const graph = setup({ dotSize: 7, on: "select" });
		graph.setSelection(["a"]);
		runFrame(16);
		expect(sizes(graph)[1]).toBe(7);
	});

	test("the second ring is fainter and slower", () => {
		const graph = setup({ density: 1, depth: 2, on: "select" });
		graph.setSelection(["a"]);
		runFrame(16);
		const motion = flowMeshOf(graph)?.geometry.getAttribute("instanceMotion");
		const rows = Array.from({ length: flowMeshOf(graph)?.count ?? 0 }, (_, dot) => [
			motion?.getX(dot),
			motion?.getY(dot),
		]);
		expect(rows.slice(0, 3).every(([speed, alpha]) => speed === 1 && Math.abs((alpha ?? 0) - 0.7) < 1e-6)).toBe(true);
		const [speed, alpha] = rows[3] ?? [];
		expect(speed).toBeCloseTo(0.55, 6);
		expect(alpha).toBeCloseTo(0.35, 6);
	});

	test("takes the edge's colour", () => {
		const graph = createGraph({ flow: { density: 1, on: "select" } });
		graph.setData({
			edges: [{ color: "#ff0000", id: "a-b", source: "a", target: "b" }],
			nodes: data.nodes.slice(0, 2),
		});
		graph.setSelection(["a"]);
		runFrame(16);
		const color = flowMeshOf(graph)?.geometry.getAttribute("instanceFlowColor");
		expect(color?.getX(0)).toBeCloseTo(1, 6);
		expect(color?.getY(0)).toBe(0);
	});
});

describe("edge flow under reduced motion", () => {
	test("dots stand still, evenly spaced, and ask for no more frames", () => {
		vi.stubGlobal("window", { devicePixelRatio: 1, matchMedia: () => ({ matches: true }) });
		const graph = setup({ density: 4, on: "select" });
		graph.setSelection(["a"]);
		expect(runFrame(16)).toBe(false);
		expect(graph.getDiagnostics().flowDots).toBe(12);
		expect(clockOf(graph)).toBe(0);
		const path = flowMeshOf(graph)?.geometry.getAttribute("instancePath");
		expect([0, 1, 2, 3].map((dot) => path?.getW(dot))).toEqual([0.125, 0.375, 0.625, 0.875]);
		expect(runFrame(2_000)).toBe(false);
		expect(clockOf(graph)).toBe(0);
	});

	test("still shows dots for a new focus", () => {
		vi.stubGlobal("window", { devicePixelRatio: 1, matchMedia: () => ({ matches: true }) });
		const graph = setup({ on: "select" });
		graph.setSelection(["a"]);
		runFrame(16);
		graph.setSelection(["b"]);
		runFrame(32);
		expect(graph.getDiagnostics().flowEdges).toBe(2);
	});
});

describe("setFlow", () => {
	test("turns the flow on and off, merging fields", () => {
		const graph = setup(undefined);
		graph.setSelection(["a"]);
		graph.setFlow({ on: "select" });
		runFrame(16);
		expect(graph.getDiagnostics().flowEdges).toBe(3);
		graph.setFlow({ density: 2 });
		runFrame(32);
		expect(graph.getDiagnostics().flowDots).toBe(6);
		graph.setFlow(false);
		runFrame(48);
		expect(graph.getDiagnostics().flowDots).toBe(0);
		expect(flowMeshOf(graph)).toBeUndefined();
		expect(graph.getFlow()).toMatchObject({ density: 2, on: "off" });
	});

	test("rejects invalid options and keeps the previous ones", () => {
		const graph = setup({ density: 3, on: "select" });
		expect(() => graph.setFlow({ density: 99 })).toThrow(/density/);
		expect(graph.getFlow()).toMatchObject({ density: 3, on: "select" });
	});

	test("the constructor rejects invalid options", () => {
		expect(() => createGraph({ flow: { depth: 5 as never } })).toThrow(/depth/);
	});
});

describe("edge flow cleanup", () => {
	test("destroy frees the dot buffers and takes the mesh out of the scene", () => {
		const graph = setup({ on: "select" });
		graph.setSelection(["a"]);
		runFrame(16);
		const mesh = flowMeshOf(graph);
		const disposed = vi.fn();
		mesh?.geometry.addEventListener("dispose", disposed);
		graph.destroy();
		expect(disposed).toHaveBeenCalledOnce();
		expect(mesh?.parent).toBeNull();
		expect(graph.getDiagnostics().flowDots).toBe(0);
	});

	test("growing the focus replaces the buffers and frees the old ones", () => {
		const nodes = Array.from({ length: 80 }, (_, index) => ({
			id: `n${index}`,
			position: { x: index * 10, y: 0, z: 0 },
		}));
		const edges = nodes.slice(1).map((node) => ({ id: `e-${node.id}`, source: "n0", target: node.id }));
		const graph = createGraph({ flow: { density: 8, on: "select" } });
		graph.setData({ edges, nodes });
		graph.setSelection(["n1"]);
		runFrame(16);
		const before = flowMeshOf(graph)?.geometry;
		const disposed = vi.fn();
		before?.addEventListener("dispose", disposed);
		graph.setSelection(["n0"]);
		runFrame(32);
		expect(graph.getDiagnostics().flowDots).toBe(79 * 8);
		expect(flowMeshOf(graph)?.geometry).not.toBe(before);
		expect(disposed).toHaveBeenCalledOnce();
	});
});
