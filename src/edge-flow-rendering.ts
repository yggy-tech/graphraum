import {
	DataTexture,
	FloatType,
	InstancedBufferAttribute,
	InstancedMesh,
	NearestFilter,
	PlaneGeometry,
	RGBAFormat,
	type Scene,
	ShaderMaterial,
} from "three";

import { createColorResolver } from "./color-cache";
import {
	autoDotWorldSize,
	FLOW_ALPHA,
	FLOW_FADE_FRACTION,
	type FlowEdge,
	type FlowPolyline,
	flowDotCount,
	flowPhase,
	flowSpeedFactor,
	type ResolvedFlowOptions,
} from "./edge-flow";
import { OUTPUT_COLOR_SPACE_FRAGMENT } from "./shader-output";
import type { GraphraumColor } from "./types";

/** Path points the vertex shader walks per dot, at least the longest curve plus its trimmed ends. */
const MAX_PATH_POINTS = 32;
/** Texels per row of the path texture. */
const PATH_TEXTURE_WIDTH = 1024;
/** Dots the first buffers hold; they double when a focus needs more. */
const INITIAL_DOT_CAPACITY = 256;

const vertexShader = `
#define FLOW_PATH_WIDTH ${PATH_TEXTURE_WIDTH}
uniform sampler2D flowPath;
uniform float flowClock;
uniform float flowViewportHeight;
uniform float flowHiddenDots;
attribute vec4 instancePath;
attribute vec2 instanceMotion;
attribute vec2 instanceSize;
attribute vec3 instanceFlowColor;
varying vec3 flowColor;
varying float flowAlpha;
varying vec2 flowUv;

vec4 pathTexel(int index) {
	return texelFetch(flowPath, ivec2(index % FLOW_PATH_WIDTH, index / FLOW_PATH_WIDTH), 0);
}

void main() {
	// The radial focus draws these dots again, crisp, so the blurred scene leaves them out.
	if (float(gl_InstanceID) < flowHiddenDots) {
		gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
		return;
	}
	float pathLength = instancePath.z;
	int first = int(instancePath.x + 0.5);
	int count = int(instancePath.y + 0.5);
	// The clock is world units walked at speed 1; each dot walks it at its own factor, so a zoom
	// that changes the pixel scale slows or speeds every dot without a jump.
	float along = mod(instancePath.w * pathLength + flowClock * instanceMotion.x, pathLength);
	vec4 previous = pathTexel(first);
	vec4 next = previous;
	for (int i = 1; i < ${MAX_PATH_POINTS}; i++) {
		if (i >= count) break;
		next = pathTexel(first + i);
		if (next.w >= along) break;
		previous = next;
	}
	float span = next.w - previous.w;
	float t = span > 0.0 ? clamp((along - previous.w) / span, 0.0, 1.0) : 0.0;
	float progress = along / pathLength;
	vec4 view = modelViewMatrix * vec4(mix(previous.xyz, next.xyz, t), 1.0);
	// World units one CSS pixel covers at the dot: constant for orthographic, with depth for perspective.
	bool perspective = projectionMatrix[2][3] < -0.5;
	float worldPerPixel = 2.0 * (perspective ? -view.z : 1.0) / (projectionMatrix[1][1] * flowViewportHeight);
	float size = instanceSize.y > 0.0 ? instanceSize.y * worldPerPixel : max(instanceSize.x, 2.0 * worldPerPixel);
	flowColor = instanceFlowColor;
	flowUv = uv;
	flowAlpha = instanceMotion.y
		* smoothstep(0.0, ${FLOW_FADE_FRACTION.toFixed(2)}, progress)
		* smoothstep(0.0, ${FLOW_FADE_FRACTION.toFixed(2)}, 1.0 - progress);
	view.xy += position.xy * size;
	gl_Position = projectionMatrix * view;
}
`;

const fragmentShader = `
varying vec3 flowColor;
varying float flowAlpha;
varying vec2 flowUv;

void main() {
	float distanceFromCenter = length(flowUv - 0.5) * 2.0;
	if (distanceFromCenter >= 1.0) discard;
	float softness = fwidth(distanceFromCenter);
	gl_FragColor = vec4(flowColor, flowAlpha * (1.0 - smoothstep(1.0 - softness, 1.0, distanceFromCenter)));
	${OUTPUT_COLOR_SPACE_FRAGMENT}
}
`;

/** The options that shape the dots themselves. */
export type FlowLook = Pick<ResolvedFlowOptions, "density" | "dotSize" | "weightBy">;

/** One edge's path and look, ready to become dots. */
export interface FlowEdgePath {
	color: GraphraumColor;
	edge: FlowEdge;
	polyline: FlowPolyline;
	/** The edge's drawn width in world units. */
	width: number;
}

/** Drawn between the edges and the nodes, in whatever order the edge mesh draws. */
export const FLOW_RENDER_ORDER_OFFSET = 0.5;

const resolveFlowColor = createColorResolver();

function nextPowerOfTwo(value: number): number {
	return 2 ** Math.ceil(Math.log2(Math.max(value, 1)));
}

function createFlowGeometry(capacity: number) {
	const geometry = new PlaneGeometry(1, 1);
	geometry.setAttribute("instancePath", new InstancedBufferAttribute(new Float32Array(capacity * 4), 4));
	geometry.setAttribute("instanceMotion", new InstancedBufferAttribute(new Float32Array(capacity * 2), 2));
	geometry.setAttribute("instanceSize", new InstancedBufferAttribute(new Float32Array(capacity * 2), 2));
	geometry.setAttribute("instanceFlowColor", new InstancedBufferAttribute(new Float32Array(capacity * 3), 3));
	return geometry;
}

function createPathTexture(rows: number) {
	const texture = new DataTexture(
		new Float32Array(PATH_TEXTURE_WIDTH * rows * 4),
		PATH_TEXTURE_WIDTH,
		rows,
		RGBAFormat,
		FloatType,
	);
	texture.minFilter = NearestFilter;
	texture.magFilter = NearestFilter;
	texture.generateMipmaps = false;
	texture.needsUpdate = true;
	return texture;
}

function instancedAttribute(geometry: PlaneGeometry, name: string): InstancedBufferAttribute {
	const attribute = geometry.getAttribute(name);
	if (!(attribute instanceof InstancedBufferAttribute)) throw new Error(`flow geometry is missing "${name}"`);
	return attribute;
}

function createFlowMaterial(texture: DataTexture): ShaderMaterial {
	return new ShaderMaterial({
		depthTest: false,
		depthWrite: false,
		fragmentShader,
		transparent: true,
		uniforms: {
			flowClock: { value: 0 },
			flowHiddenDots: { value: 0 },
			flowPath: { value: texture },
			flowViewportHeight: { value: 1 },
		},
		vertexShader,
	});
}

/** A material that draws every dot and shares the clock, path texture and viewport of `main`. */
function createCrispMaterial(main: ShaderMaterial): ShaderMaterial {
	const material = createFlowMaterial(main.uniforms.flowPath?.value);
	// Same uniform objects, so one write per frame (and a swapped path texture) reaches both.
	for (const name of ["flowClock", "flowPath", "flowViewportHeight"]) {
		const shared = main.uniforms[name];
		if (shared) material.uniforms[name] = shared;
	}
	material.depthTest = main.depthTest;
	return material;
}

/** Per-frame inputs of the flow layer. */
export interface FlowFrame {
	/** World units walked at speed 1 so far. */
	clock: number;
	/** Whether dots depth-test against the node impostors, as the edges do. */
	depthTest: boolean;
	/** Render order of the edge mesh; the dots draw just after it. */
	edgeRenderOrder: number;
	/** Canvas height in CSS pixels. */
	viewportHeight: number;
}

/**
 * The edge flow: one instanced draw of camera-facing dots, placed on the GPU. Each dot knows its path
 * (a run of texels in a data texture), its phase and its speed; the vertex shader finds its place from
 * one clock uniform, so a running flow costs one uniform write and one draw call a frame and nothing
 * per dot. The mesh is in the scene only while dots exist, which keeps the two-draw-call baseline for
 * a graph with nothing in focus. Buffers grow with the focus and are rewritten only when it changes.
 */
export class EdgeFlowLayer {
	private capacity = 0;
	private crisp: InstancedMesh<PlaneGeometry, ShaderMaterial> | null = null;
	private crispMaterial: ShaderMaterial | null = null;
	private dotTotal = 0;
	private edgeTotal = 0;
	private firstRingDots = 0;
	private geometry: PlaneGeometry | null = null;
	private material: ShaderMaterial | null = null;
	private mesh: InstancedMesh<PlaneGeometry, ShaderMaterial> | null = null;
	private rows = 0;
	private readonly scene: Scene;
	private texture: DataTexture | null = null;
	/** Mean of the path points, for the pixel scale in 3D. */
	readonly center = { x: 0, y: 0, z: 0 };

	constructor(scene: Scene) {
		this.scene = scene;
	}

	get dots(): number {
		return this.dotTotal;
	}

	get edges(): number {
		return this.edgeTotal;
	}

	/** Whether dots exist, so frames must keep drawing them. */
	get active(): boolean {
		return this.dotTotal > 0;
	}

	/** Dots of the focused node's own edges, which sort first. */
	get firstRing(): number {
		return this.firstRingDots;
	}

	/** Replaces the dots with those of `paths`, nearest ring first. Reuses buffers that are big enough. */
	set(paths: readonly FlowEdgePath[], options: FlowLook, still: boolean) {
		const texels = paths.reduce((sum, { polyline }) => sum + polyline.cumulative.length, 0);
		const counts = paths.map(({ edge }) => flowDotCount(options, edge.weight));
		const dots = counts.reduce((sum, count) => sum + count, 0);
		if (dots === 0) {
			this.clear();
			return;
		}
		this.reserve(dots, Math.ceil(texels / PATH_TEXTURE_WIDTH));
		const geometry = this.geometry as PlaneGeometry;
		const path = instancedAttribute(geometry, "instancePath");
		const motion = instancedAttribute(geometry, "instanceMotion");
		const size = instancedAttribute(geometry, "instanceSize");
		const color = instancedAttribute(geometry, "instanceFlowColor");
		const texelData = (this.texture as DataTexture).image.data as unknown as Float32Array;
		const sum = { x: 0, y: 0, z: 0 };
		let texel = 0;
		let dot = 0;
		this.firstRingDots = 0;
		for (const [pathIndex, { color: edgeColor, edge, polyline, width }] of paths.entries()) {
			const pointCount = polyline.cumulative.length;
			const length = polyline.cumulative[pointCount - 1] ?? 0;
			for (let point = 0; point < pointCount; point += 1) {
				const x = polyline.points[point * 3] ?? 0;
				const y = polyline.points[point * 3 + 1] ?? 0;
				const z = polyline.points[point * 3 + 2] ?? 0;
				texelData.set([x, y, z, polyline.cumulative[point] ?? 0], (texel + point) * 4);
				sum.x += x;
				sum.y += y;
				sum.z += z;
			}
			const rgb = resolveFlowColor(edgeColor);
			const dotCount = counts[pathIndex] ?? 0;
			const speed = flowSpeedFactor(options, edge.level, edge.weight);
			for (let index = 0; index < dotCount; index += 1) {
				path.setXYZW(dot, texel, pointCount, length, flowPhase(edge.edgeIndex, index, dotCount, still));
				motion.setXY(dot, speed, FLOW_ALPHA[edge.level]);
				size.setXY(dot, autoDotWorldSize(width), options.dotSize === "auto" ? 0 : options.dotSize);
				color.setXYZ(dot, rgb.r, rgb.g, rgb.b);
				dot += 1;
			}
			if (edge.level === 1) this.firstRingDots = dot;
			texel += pointCount;
		}
		const pointTotal = Math.max(texel, 1);
		this.center.x = sum.x / pointTotal;
		this.center.y = sum.y / pointTotal;
		this.center.z = sum.z / pointTotal;
		for (const attribute of [path, motion, size, color]) {
			attribute.clearUpdateRanges();
			attribute.addUpdateRange(0, dots * attribute.itemSize);
			attribute.needsUpdate = true;
		}
		(this.texture as DataTexture).needsUpdate = true;
		this.dotTotal = dots;
		this.edgeTotal = paths.length;
		if (this.mesh) this.mesh.count = dots;
	}

	/** Drops every dot and takes the mesh out of the scene. Buffers stay for the next focus. */
	clear() {
		this.dotTotal = 0;
		this.edgeTotal = 0;
		this.firstRingDots = 0;
		if (this.mesh) this.mesh.count = 0;
		this.syncScene();
	}

	/** Writes this frame's clock and draw setup, and keeps the mesh in the scene only while it has dots. */
	update(frame: FlowFrame) {
		const { material, mesh } = this;
		if (!mesh || !material) return;
		material.uniforms.flowClock.value = frame.clock;
		material.uniforms.flowViewportHeight.value = Math.max(frame.viewportHeight, 1);
		for (const target of [material, this.crispMaterial]) {
			if (target && target.depthTest !== frame.depthTest) {
				target.depthTest = frame.depthTest;
				target.needsUpdate = true;
			}
		}
		const order = frame.edgeRenderOrder + FLOW_RENDER_ORDER_OFFSET;
		mesh.renderOrder = order;
		if (this.crisp) this.crisp.renderOrder = order;
		this.syncScene();
	}

	/**
	 * Draws the dots of the focused node's own edges again in `crispScene`, which the radial focus
	 * composes over its blurred frame, and leaves them out of the main scene while it does. Pass null
	 * to put them back; call it with null every frame the radial focus does not run.
	 */
	syncCrisp(crispScene: Scene | null) {
		const { geometry, material } = this;
		const wanted = crispScene !== null && this.firstRingDots > 0 && geometry !== null && material !== null;
		if (!wanted) {
			this.crisp?.removeFromParent();
			if (material) material.uniforms.flowHiddenDots.value = 0;
			return;
		}
		if (!this.crisp || this.crisp.geometry !== geometry) {
			this.crisp?.removeFromParent();
			this.crispMaterial ??= createCrispMaterial(material);
			this.crisp = this.createMesh(geometry, this.crispMaterial);
		}
		this.crisp.count = this.firstRingDots;
		this.crisp.renderOrder = this.mesh?.renderOrder ?? 0;
		material.uniforms.flowHiddenDots.value = this.firstRingDots;
		if (this.crisp.parent !== crispScene) crispScene.add(this.crisp);
	}

	dispose() {
		for (const mesh of [this.mesh, this.crisp]) {
			mesh?.removeFromParent();
			mesh?.dispose();
		}
		this.geometry?.dispose();
		this.texture?.dispose();
		this.material?.dispose();
		this.crispMaterial?.dispose();
		this.crispMaterial = null;
		this.mesh = null;
		this.crisp = null;
		this.geometry = null;
		this.texture = null;
		this.material = null;
		this.capacity = 0;
		this.rows = 0;
		this.dotTotal = 0;
		this.edgeTotal = 0;
		this.firstRingDots = 0;
	}

	private syncScene() {
		const { mesh } = this;
		if (!mesh) return;
		if (this.dotTotal > 0 && mesh.parent === null) this.scene.add(mesh);
		else if (this.dotTotal === 0 && mesh.parent !== null) this.scene.remove(mesh);
	}

	/** Makes room for `dots` dots and `rows` rows of path texels, doubling what no longer fits. */
	private reserve(dots: number, rows: number) {
		const neededRows = Math.max(rows, 1);
		const fresh = !this.geometry || !this.texture || !this.material || !this.mesh;
		if (fresh || dots > this.capacity) {
			const capacity = nextPowerOfTwo(Math.max(dots, INITIAL_DOT_CAPACITY));
			const previous = this.geometry;
			this.geometry = createFlowGeometry(capacity);
			previous?.dispose();
			this.capacity = capacity;
			if (this.mesh) this.mesh.geometry = this.geometry;
		}
		if (fresh || neededRows > this.rows) {
			const rowCount = nextPowerOfTwo(neededRows);
			const previous = this.texture;
			this.texture = createPathTexture(rowCount);
			previous?.dispose();
			this.rows = rowCount;
			if (this.material) this.material.uniforms.flowPath.value = this.texture;
		}
		const geometry = this.geometry as PlaneGeometry;
		const texture = this.texture as DataTexture;
		this.material ??= createFlowMaterial(texture);
		if (!this.mesh) {
			this.mesh = this.createMesh(geometry, this.material);
			this.mesh.name = "graphraum-flow";
		}
	}

	private createMesh(geometry: PlaneGeometry, material: ShaderMaterial) {
		// Like the edge mesh, an InstancedMesh for its per-instance draw count only: the shader reads
		// no instance matrix, and the dots are never raycast.
		const mesh = new InstancedMesh(geometry, material, 1);
		mesh.count = 0;
		mesh.frustumCulled = false;
		mesh.raycast = () => {};
		return mesh;
	}
}
