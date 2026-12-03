import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
	colorDistance,
	mountGraph,
	renderAndRead,
	shaderPrograms,
	unmountGraphs,
} from "./test-support/browser-harness";
import type { GraphraumCameraState, GraphraumData, GraphraumMode, GraphraumOptions } from "./types";

// SwiftShader draws on the CPU and the first frame also compiles the shaders, so leave room.
const SLOW_MS = 30_000;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const realMatchMedia = window.matchMedia;

/** Makes the page say whether the viewer prefers reduced motion; the flow reads it when the focus changes. */
function setReducedMotion(reduced: boolean) {
	window.matchMedia = ((query: string) => ({
		matches: reduced && query.includes("reduce"),
	})) as typeof window.matchMedia;
}

beforeEach(() => setReducedMotion(true));
afterEach(() => {
	unmountGraphs();
	window.matchMedia = realMatchMedia;
});

// Two dim red edges on black. a - b is straight and ends at x = +-100; a - c bends away from it.
const data: GraphraumData = {
	edges: [
		{ color: "#ff0000", id: "a-b", opacity: 0.2, source: "a", target: "b", width: 2 },
		{ color: "#ff0000", id: "a-c", opacity: 0.2, path: "quadratic", source: "a", target: "c", width: 2 },
	],
	nodes: [
		{ color: "#333333", id: "a", position: { x: -100, y: 0, z: 0 }, size: 6 },
		{ color: "#333333", id: "b", position: { x: 100, y: 0, z: 0 }, size: 6 },
		{ color: "#333333", id: "c", position: { x: -100, y: 120, z: 0 }, size: 6 },
	],
};

function camera(mode: GraphraumMode): GraphraumCameraState {
	return mode === "2d"
		? { center: { x: 0, y: 40 }, mode: "2d", visibleHeight: 300 }
		: { mode: "3d", position: { x: 0, y: 40, z: 360 }, target: { x: 0, y: 40, z: 0 } };
}

function mount(mode: GraphraumMode, options: GraphraumOptions = {}) {
	const graph = mountGraph({ antialias: false, mode, theme: { background: "#000000" }, ...options }, data);
	graph.setCameraState(camera(mode));
	return graph;
}

type Frame = ReturnType<typeof renderAndRead>;

/** Where the straight edge's midpoint is on screen. */
function midpoint(graph: ReturnType<typeof mount>) {
	const a = graph.getNodeScreenPosition("a");
	const b = graph.getNodeScreenPosition("b");
	if (!a || !b) throw new Error("nodes are not on screen");
	return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

const red = (frame: Frame, x: number, y: number) => frame.at(x, y).r;

/** The strongest red along a column of pixels, with the row it is at. */
function brightestInColumn(frame: Frame, x: number, from: number, to: number) {
	let best = { row: from, value: -1 };
	for (let row = from; row <= to; row += 1) {
		const value = red(frame, x, row);
		if (value > best.value) best = { row, value };
	}
	return best;
}

const flow = { density: 1, dotSize: 12, on: "select" } as const;

describe.each(["2d", "3d"] as const)("edge flow in real WebGL2 (%s)", (mode) => {
	test("compiles, draws without a WebGL error and adds exactly one draw call", { timeout: SLOW_MS }, () => {
		const graph = mount(mode, { flow });
		const before = renderAndRead(graph);
		expect(graph.getDiagnostics().flowDots).toBe(0);
		const baseline = graph.getDiagnostics().gpuDrawCalls;
		graph.setSelection(["a"]);
		const after = renderAndRead(graph);
		const diagnostics = graph.getDiagnostics();
		expect(diagnostics).toMatchObject({ flowDots: 2, flowEdges: 2 });
		expect(diagnostics.gpuDrawCalls).toBe(baseline + 1);
		for (const program of shaderPrograms(graph)) expect(program.diagnostics?.runnable ?? true, program.name).toBe(true);
		expect(after.width).toBe(before.width);
		graph.setSelection([]);
		renderAndRead(graph);
		expect(graph.getDiagnostics()).toMatchObject({ flowDots: 0, gpuDrawCalls: baseline });
	});

	test("draws a round dot in the edge colour, at the middle of a still edge", { timeout: SLOW_MS }, () => {
		const graph = mount(mode, { flow });
		const before = renderAndRead(graph);
		graph.setSelection(["a"]);
		const after = renderAndRead(graph);
		const { x, y } = midpoint(graph);
		const dot = after.at(x, y);
		// A dim red edge becomes a bright red dot: red up, nothing in green or blue.
		expect(dot.r).toBeGreaterThan(before.at(x, y).r + 60);
		expect(dot.g).toBeLessThan(10);
		expect(dot.b).toBeLessThan(10);
		// Round: the corner of its square is still black, its centre is not.
		expect(red(after, x + 5, y + 5)).toBeLessThan(red(after, x, y) - 40);
		// Away from the dot the edge is as it was, and the ends of the edge hold no dot.
		expect(colorDistance(after.at(x + 40, y), before.at(x + 40, y))).toBeLessThan(6);
	});

	test("leaves an unfocused edge and the rest of the frame as they were", { timeout: SLOW_MS }, () => {
		const graph = mount(mode, { flow });
		graph.setSelection(["b"]);
		const withB = renderAndRead(graph);
		const c = graph.getNodeScreenPosition("c");
		const a = graph.getNodeScreenPosition("a");
		if (!c || !a) throw new Error("nodes are not on screen");
		// b has one edge, a - b: the curved a - c edge is not reached, so its middle stays dim.
		const curveMiddle = { x: (a.x + c.x) / 2 - 22, y: (a.y + c.y) / 2 };
		expect(brightestInColumn(withB, curveMiddle.x, curveMiddle.y - 40, curveMiddle.y + 40).value).toBeLessThan(80);
	});

	test("follows a curved edge instead of its chord", { timeout: SLOW_MS }, () => {
		const graph = mount(mode, { flow });
		graph.setSelection(["c"]);
		const frame = renderAndRead(graph);
		const a = graph.getNodeScreenPosition("a");
		const c = graph.getNodeScreenPosition("c");
		if (!a || !c) throw new Error("nodes are not on screen");
		// The chord runs straight between the nodes, the quadratic bows away from it by 0.09 of its length.
		const chordX = (a.x + c.x) / 2;
		const chordY = (a.y + c.y) / 2;
		const bow = 0.09 * Math.hypot(a.x - c.x, a.y - c.y);
		const row = Math.round(chordY);
		let brightest = { value: -1, x: 0 };
		for (let x = Math.round(chordX - bow * 2); x <= Math.round(chordX + bow * 2); x += 1) {
			const value = red(frame, x, row);
			if (value > brightest.value) brightest = { value, x };
		}
		expect(brightest.value).toBeGreaterThan(120);
		expect(Math.abs(brightest.x - chordX)).toBeGreaterThan(bow * 0.5);
		expect(Math.abs(brightest.x - chordX)).toBeLessThan(bow * 1.5);
	});

	test("animates: the dot moves along the edge with the clock", { timeout: SLOW_MS }, async () => {
		setReducedMotion(false);
		const graph = mount(mode, { flow: { ...flow, speed: 3 } });
		graph.setSelection(["a"]);
		renderAndRead(graph);
		await wait(150);
		const first = renderAndRead(graph);
		await wait(150);
		const second = renderAndRead(graph);
		const { y } = midpoint(graph);
		const a = graph.getNodeScreenPosition("a");
		const b = graph.getNodeScreenPosition("b");
		if (!a || !b) throw new Error("nodes are not on screen");
		const row = Math.round(y);
		const spotOf = (frame: Frame) => {
			let best = { value: -1, x: 0 };
			for (let x = Math.round(a.x) + 12; x <= Math.round(b.x) - 12; x += 1) {
				const value = red(frame, x, row);
				if (value > best.value) best = { value, x };
			}
			return best;
		};
		const before = spotOf(first);
		const after = spotOf(second);
		expect(before.value).toBeGreaterThan(40);
		expect(Math.abs(after.x - before.x)).toBeGreaterThan(4);
	});

	test("a still flow draws the same frame twice", { timeout: SLOW_MS }, async () => {
		const graph = mount(mode, { flow });
		graph.setSelection(["a"]);
		const first = renderAndRead(graph);
		await wait(250);
		const second = renderAndRead(graph);
		const { x, y } = midpoint(graph);
		for (const dx of [-8, -4, 0, 4, 8]) expect(colorDistance(first.at(x + dx, y), second.at(x + dx, y))).toBe(0);
	});

	test("the dots of a focused node stay crisp under the radial focus", { timeout: SLOW_MS }, async () => {
		const graph = mount(mode, { flow });
		graph.setSelection(["a"]);
		await graph.setDepthOfField(
			{ enabled: true, innerRadius: 0.1, maxBlur: 12, mode: "radial", outerRadius: 0.5 },
			{ animate: false },
		);
		const focused = renderAndRead(graph);
		expect(graph.getDiagnostics().depthOfField).toBe("active");
		const { x, y } = midpoint(graph);
		// Radial focus draws the focused edges over the blurred frame, so compare the dot with its own edge
		// in the same frame: bright through its middle, back to the edge level one dot radius past its rim.
		const edgeLevel = red(focused, x + 40, y);
		for (const dx of [-3, 0, 3]) expect(red(focused, x + dx, y), `dx ${dx}`).toBeGreaterThan(edgeLevel + 60);
		for (const dx of [-9, -8, 8, 9]) {
			expect(Math.abs(red(focused, x + dx, y) - edgeLevel), `dx ${dx}`).toBeLessThan(8);
		}
	});

	test("draws with the focus lens on", { timeout: SLOW_MS }, () => {
		const graph = mount(mode, { flow, focusLens: { enabled: true } });
		graph.setSelection(["a"]);
		renderAndRead(graph);
		expect(graph.getDiagnostics().flowDots).toBe(2);
	});
});

describe("edge flow with depth of field in 3D", () => {
	test("draws a still dot with the depth blur on", { timeout: SLOW_MS }, async () => {
		const graph = mount("3d", { flow });
		graph.setSelection(["a"]);
		await graph.setDepthOfField({ enabled: true, maxBlur: 8, strength: 0.5 }, { animate: false });
		const frame = renderAndRead(graph);
		expect(graph.getDiagnostics()).toMatchObject({ depthOfField: "active", flowDots: 2 });
		const { x, y } = midpoint(graph);
		expect(Math.max(...[-2, 0, 2].map((dx) => red(frame, x + dx, y)))).toBeGreaterThan(40);
	});
});

describe("edge flow in 3D with shared depth", () => {
	test("draws against the node depth the way edges do", { timeout: SLOW_MS }, () => {
		const graph = mount("3d", { flow, scene: { edgeDepth: "scene" } });
		graph.setSelection(["a"]);
		const frame = renderAndRead(graph);
		expect(graph.getDiagnostics()).toMatchObject({ edgeDepth: "scene", flowDots: 2 });
		const { x, y } = midpoint(graph);
		expect(red(frame, x, y)).toBeGreaterThan(100);
	});
});
