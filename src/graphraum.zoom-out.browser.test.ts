import { afterEach, expect, test } from "vitest";
import {
	CANVAS_HEIGHT,
	CANVAS_WIDTH,
	colorDistance,
	hexToRgb,
	mountGraph,
	renderAndRead,
	unmountGraphs,
} from "./test-support/browser-harness";

const NODE = "#e0503c";

afterEach(unmountGraphs);

function wheel(graph: ReturnType<typeof mountGraph>, turns: number, deltaY: number) {
	const canvas = document.querySelector("canvas");
	if (!canvas) throw new Error("expected a canvas");
	const { left, top } = canvas.getBoundingClientRect();
	for (let turn = 0; turn < turns; turn += 1) {
		const at = { clientX: left + CANVAS_WIDTH / 2, clientY: top + CANVAS_HEIGHT / 2 };
		canvas.dispatchEvent(new WheelEvent("wheel", { ...at, bubbles: true, cancelable: true, deltaY }));
	}
	const state = graph.getCameraState();
	if (state.mode !== "3d") throw new Error("expected a 3D camera");
	return state;
}

test("the graph stays drawn when the wheel zooms far out from a close-up, and back in", () => {
	const graph = mountGraph(
		{ mode: "3d", theme: { background: "#102030", node: NODE } },
		{ edges: [], nodes: [{ id: "a", position: { x: 0, y: 0, z: 0 }, size: 400 }] },
	);
	const drawn = () => colorDistance(renderAndRead(graph).at(CANVAS_WIDTH / 2, CANVAS_HEIGHT / 2), hexToRgb(NODE)) < 40;
	graph.setCameraState({
		mode: "3d",
		position: { x: 0, y: 0, z: 420 },
		target: { x: 0, y: 0, z: 410 },
		up: { x: 0, y: 1, z: 0 },
	} as Parameters<typeof graph.setCameraState>[0]);

	const out = wheel(graph, 100, 120);
	expect(out.position.z).toBeGreaterThan(3000);
	expect(drawn()).toBe(true);

	wheel(graph, 60, -120);
	expect(drawn()).toBe(true);
});
