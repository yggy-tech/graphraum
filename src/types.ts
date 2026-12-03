export type GraphraumColor = number | string;

export type GraphraumMode = "2d" | "3d";

/**
 * How edges and nodes share depth in 3D.
 * - `behind-nodes` (default): edges draw under every node, wherever they run.
 * - `scene`: circle nodes render as sphere impostors that write their surface depth, and edges and
 *   arrowheads depth-test against them, so an edge passes in front of or behind a node by its real
 *   position. No extra draw calls. A no-op in 2D.
 */
export type GraphraumEdgeDepth = "behind-nodes" | "scene";

/**
 * How 3D nodes are shaded. 2D always renders `flat`.
 * - `flat` (default): today's filled shapes.
 * - `lit`: circles become spheres lit by the sun and a sky/ground ambient, with a soft highlight.
 *   Other shapes get a bevel. The stroke stays unlit, so it reads as a rim around the node.
 * - `toon`: like `lit`, with the light quantised into three bands and a hard highlight.
 */
export type GraphraumShading = "flat" | "lit" | "toon";

/** A directional light for `lit` and `toon` shading. It is fixed in the world, not to the camera. */
export interface GraphraumSunOptions {
	/** Degrees around the vertical axis, any finite number. Default 220. */
	azimuth?: number;
	/** Degrees above the horizon, 10 to 85. Default 55. */
	elevation?: number;
	/** Default `"#ffffff"`. */
	color?: GraphraumColor;
	/** 0 to 4. Default 0.6. */
	intensity?: number;
}

/** Hemisphere ambient light: `sky` lights surfaces that face up, `ground` those that face down. */
export interface GraphraumAmbientOptions {
	/** Default `"#ffffff"`. */
	sky?: GraphraumColor;
	/** Default `"#a3a8b3"`. */
	ground?: GraphraumColor;
	/** 0 to 4. Default 0.55. */
	intensity?: number;
}

/** Scene options for `Graphraum.setScene`. Every field is optional; omitted fields keep their value. */
export interface GraphraumSceneOptions {
	/** Default `"behind-nodes"`. */
	edgeDepth?: GraphraumEdgeDepth;
	/** Default `"flat"`. 3D only. */
	shading?: GraphraumShading;
	/** Merged field by field, so `{ sun: { azimuth: 90 } }` keeps the other sun settings. */
	sun?: GraphraumSunOptions;
	/** Merged field by field. */
	ambient?: GraphraumAmbientOptions;
}

/** The scene options in effect, as returned by `Graphraum.getScene`. */
export interface ResolvedGraphraumSceneOptions {
	readonly edgeDepth: GraphraumEdgeDepth;
	readonly shading: GraphraumShading;
	readonly sun: Readonly<Required<GraphraumSunOptions>>;
	readonly ambient: Readonly<Required<GraphraumAmbientOptions>>;
}

export type GraphraumNodeState = "dimmed" | "focused" | "hovered" | "selected";

/** Application-owned edge state applied with `setEdgeState`. Edge selection uses `setEdgeSelection`. */
export type GraphraumEdgeState = "dimmed";

export type GraphraumNodeShape = "circle" | "diamond" | "hexagon" | "pill" | "rounded" | "square" | "triangle";

export interface GraphraumPosition {
	x: number;
	y: number;
	z?: number;
}

type GraphraumAttributes<Attributes> = [Attributes] extends [undefined]
	? { attributes?: never }
	: { attributes: Attributes };

/** One extra colour of a blended node fill. */
export interface GraphraumNodeBlend {
	color: GraphraumColor;
	/** Share of the fill, 0..1. The node's own `color` takes what the blend colours leave. */
	weight: number;
}

export interface GraphraumNodeGeometry {
	id: string;
	position: GraphraumPosition;
	/**
	 * Up to two more colours blended into the fill with `color` as soft radial blobs, each as large as its
	 * `weight`. Drawn in the same pass as the node and costs no draw call.
	 */
	blend?: readonly GraphraumNodeBlend[];
	color?: GraphraumColor;
	/**
	 * Opt-in soft halo in 0..1 (default 0, none). Glowing nodes add one batched draw call;
	 * see the visual-language docs for the radius and opacity mapping.
	 */
	glow?: number;
	height?: number;
	/**
	 * Index into the icon atlas set with `setIconAtlas`; undefined draws no icon. The icon is a
	 * flat decal tinted over the fill and is drawn in the same pass as the node.
	 */
	icon?: number;
	shape?: GraphraumNodeShape;
	size?: number;
	strokeColor?: GraphraumColor;
	strokeWidth?: number;
	width?: number;
}

export type GraphraumNode<NodeAttributes = undefined> = GraphraumNodeGeometry & GraphraumAttributes<NodeAttributes>;

export interface GraphraumNodeUpdate {
	color?: GraphraumColor | undefined;
	glow?: number | undefined;
	height?: number | undefined;
	/** Index into the icon atlas, or undefined to remove the icon. */
	icon?: number | undefined;
	id: string;
	position?: GraphraumPosition;
	shape?: GraphraumNodeShape | undefined;
	size?: number | undefined;
	strokeColor?: GraphraumColor | undefined;
	strokeWidth?: number | undefined;
	width?: number | undefined;
}

/** A transferable XYZ position batch in the same order as `nodeIds`. */
export interface GraphraumLayoutPositions {
	nodeIds: readonly string[];
	positions: Float32Array;
}

export type GraphraumEdgeStyle = "solid" | "dashed" | "dotted";
export type GraphraumEdgeMarker = "none" | "triangle";
export type GraphraumEdgeMarkerEnd = "target" | "source" | "both";
export type GraphraumEdgePath = "straight" | "quadratic" | "cubic";

export type GraphraumEdge<EdgeAttributes = undefined> = {
	color?: GraphraumColor;
	width?: number;
	opacity?: number;
	style?: GraphraumEdgeStyle;
	marker?: GraphraumEdgeMarker;
	markerSize?: number;
	markerEnd?: GraphraumEdgeMarkerEnd;
	path?: GraphraumEdgePath;
	controlPoints?: readonly GraphraumPosition[];
	id: string;
	source: string;
	target: string;
	/**
	 * Optional evidence weight, 0..1 (values outside are clamped). Only `flow.weightBy: "evidence"` reads
	 * it: a heavier edge gets more and faster dots. Use `flow.weight` to derive it from your own fields.
	 */
	weight?: number;
} & GraphraumAttributes<EdgeAttributes>;

export interface GraphraumData<NodeAttributes = undefined, EdgeAttributes = undefined> {
	nodes: readonly GraphraumNode<NodeAttributes>[];
	edges: readonly GraphraumEdge<EdgeAttributes>[];
}

export interface GraphraumSetDataOptions {
	/**
	 * Fit the camera to the new data (default `true`). `false` replaces the data and leaves the camera
	 * where it is, for hosts that pass a full snapshot on every change. On a graph that never had a
	 * fit the camera keeps its initial pose, so call `fitView()` once after the first data.
	 */
	fit?: boolean;
}

export type GraphraumNodeDragPhase = "start" | "move" | "end" | "cancel";

/** One step of a node drag. `cancel` carries the position the node was restored to (or left at). */
export interface GraphraumNodeDragEvent {
	nodeId: string;
	phase: GraphraumNodeDragPhase;
	position: GraphraumPosition;
}

export interface GraphraumNodeDragOptions {
	enabled: boolean;
}

export interface GraphraumCameraPoint3d {
	x: number;
	y: number;
	z: number;
}

/**
 * A 2D view: where the camera looks and how much of the world it shows from top to bottom. The
 * visible width follows the canvas aspect, so a state read on one canvas size fits another.
 */
export interface GraphraumCameraState2d {
	center: { x: number; y: number };
	mode: "2d";
	/** World units from the top to the bottom edge of the canvas, with the current zoom applied. */
	visibleHeight: number;
}

/** A 3D view: the camera position and the point it orbits and looks at. */
export interface GraphraumCameraState3d {
	mode: "3d";
	position: GraphraumCameraPoint3d;
	target: GraphraumCameraPoint3d;
}

/** The camera pose as plain JSON, for saving a view and restoring it with `setCameraState()`. */
export type GraphraumCameraState = GraphraumCameraState2d | GraphraumCameraState3d;

export interface GraphraumDataPatch<NodeAttributes = undefined, EdgeAttributes = undefined> {
	addedNodes?: readonly GraphraumNode<NodeAttributes>[];
	addedEdges?: readonly GraphraumEdge<EdgeAttributes>[];
	removedNodeIds?: readonly string[];
	removedEdgeIds?: readonly string[];
}

/** How nodes added by a patch appear. */
export interface GraphraumEnterOptions {
	/** Time one node takes to grow from nothing to its size, in milliseconds. Defaults to 420. */
	durationMs?: number;
	/**
	 * Spread of the start times over the added nodes, in patch order, in milliseconds. Defaults to 0 (all
	 * at once). A stream that adds a few hundred nodes at a time reads as continuous with a stagger
	 * close to its patch interval.
	 */
	staggerMs?: number;
}

export interface GraphraumDataPatchOptions {
	/**
	 * Grow the added nodes in instead of showing them at once: `true` for the defaults, or the timing.
	 * Ignored under reduced motion.
	 */
	enter?: boolean | GraphraumEnterOptions;
}

export interface GraphraumNodeVisual {
	color?: GraphraumColor;
	/**
	 * Opt-in soft halo in 0..1 (default 0, none). Glowing nodes add one batched draw call;
	 * see the visual-language docs for the radius and opacity mapping.
	 */
	glow?: number;
	height?: number;
	/**
	 * Index into the icon atlas set with `setIconAtlas`; undefined draws no icon. The icon is a
	 * flat decal tinted over the fill and is drawn in the same pass as the node.
	 */
	icon?: number;
	shape?: GraphraumNodeShape;
	size?: number;
	strokeColor?: GraphraumColor;
	strokeWidth?: number;
	width?: number;
}

export interface GraphraumEdgeVisual {
	color?: GraphraumColor;
	width?: number;
	opacity?: number;
	style?: GraphraumEdgeStyle;
	marker?: GraphraumEdgeMarker;
	markerSize?: number;
	markerEnd?: GraphraumEdgeMarkerEnd;
	path?: GraphraumEdgePath;
	controlPoints?: readonly GraphraumPosition[];
}

export type GraphraumPropertyValue = boolean | null | number | string;

export interface GraphraumPresentationProperty {
	id: string;
	label: string;
	value: GraphraumPropertyValue;
}

export interface GraphraumPresentationAction {
	disabled?: boolean;
	id: string;
	label: string;
}

export interface GraphraumPresentation {
	actions?: readonly GraphraumPresentationAction[];
	properties?: readonly GraphraumPresentationProperty[];
	subtitle?: string;
	title: string;
}

export interface CompiledGraphraumPresentation extends GraphraumPresentation {
	actions: readonly Readonly<GraphraumPresentationAction>[];
	properties: readonly Readonly<GraphraumPresentationProperty>[];
}

export interface GraphraumScreenPosition {
	/** The node's drawn radius in CSS pixels, with perspective and the focus lens applied. */
	radius: number;
	visible: boolean;
	x: number;
	y: number;
}

export interface GraphraumOverlayNode {
	id: string;
	presentation: CompiledGraphraumPresentation | null;
}

export interface GraphraumLabelCandidate {
	id: string;
	importance: number;
	visible: boolean;
}

export interface GraphraumOverlayOptions {
	/**
	 * Label refresh policy. `manual` only shows ids from `setLabels()`. `auto` budgets by
	 * importance on view change. `focus` budgets selected ∪ hovered ∪ 1-hop neighbors first.
	 * When omitted, `autoLabels: true` maps to `auto` for compatibility; otherwise `manual`.
	 */
	labelPolicy?: "manual" | "auto" | "focus";
	/**
	 * When `labelPolicy` is `focus`, controls whether leftover budget is filled by importance.
	 * Default `importance`. Use `none` for selected/hover/neighbor labels only.
	 */
	focusLabelFill?: "importance" | "none";
	/**
	 * @deprecated Prefer `labelPolicy: "auto"`. When `labelPolicy` is omitted, `true` enables `auto`.
	 */
	autoLabels?: boolean;
	/**
	 * When set with `renderToolbar`, keeps the toolbar pinned to the selected or hovered node.
	 * Default `false` — host calls `setToolbar` manually.
	 */
	autoToolbar?: false | "selected" | "hovered";
	overlayClassName?: string;
	maxLabels?: number;
	/**
	 * Hard cap for host HTML focus cards. Default 24. Manual `setRichNodes` throws when exceeded;
	 * `autoRichNodes` slices to the cap.
	 */
	maxRichNodes?: number;
	labelClassName?: string;
	toolbarClassName?: string;
	richNodeClassName?: string;
	/**
	 * When set with `renderRichNode`, keeps focus cards on selected and/or hovered nodes.
	 * Default `false` — host calls `setRichNodes`.
	 */
	autoRichNodes?: false | "selected" | "hovered" | "focus";
	renderLabel?: (node: GraphraumOverlayNode) => HTMLElement | null;
	renderToolbar?: (node: GraphraumOverlayNode) => HTMLElement | null;
	/** Host HTML for a strictly bounded focused subset. Not the dense node path. */
	renderRichNode?: (node: GraphraumOverlayNode) => HTMLElement | null;
}

export interface GraphraumNodeEncoding {
	presentation?: GraphraumPresentation;
	visual?: GraphraumNodeVisual;
}

export interface GraphraumEdgeEncoding {
	presentation?: GraphraumPresentation;
	visual?: GraphraumEdgeVisual;
}

export interface GraphraumVisualMapper<NodeAttributes = undefined, EdgeAttributes = undefined> {
	edge?: (edge: Readonly<GraphraumEdge<EdgeAttributes>>) => GraphraumEdgeEncoding | undefined;
	node?: (node: Readonly<GraphraumNode<NodeAttributes>>) => GraphraumNodeEncoding | undefined;
}

/**
 * Canvas backdrop.
 * - CSS color string paints a solid WebGL clear
 * - `null` / `"transparent"` leaves the canvas clear so a host CSS color, gradient, or pattern shows through
 * - `{ type: "pattern", source }` uses an image/canvas/bitmap as `scene.background`
 */
export type GraphraumPatternBackground = {
	type: "pattern";
	source: CanvasImageSource;
	/** Horizontal and vertical tile count. Default `[1, 1]` stretches to fill. */
	repeat?: readonly [number, number];
};

export type GraphraumBackground = GraphraumColor | GraphraumPatternBackground | "transparent" | null;

export type GraphraumThemeName = "dark" | "light";

/**
 * Overlay label look, written as `--graphraum-label-*` CSS custom properties on the graph container
 * (the overlay sits inside it). A field you leave out is not written, so the host's CSS decides.
 * Values are any CSS value; they are applied with `style.setProperty`, so no CSP change is needed.
 */
export interface GraphraumLabelStyle {
	/** `--graphraum-label-bg`: a CSS background. */
	bg?: string;
	/** `--graphraum-label-border`: a CSS border colour. */
	border?: string;
	/** `--graphraum-label-fg`: a CSS text colour. */
	fg?: string;
	/** `--graphraum-label-font`: a CSS font-family list. */
	font?: string;
	/** `--graphraum-label-padding`: CSS padding, e.g. `2px 6px`. */
	padding?: string;
	/** `--graphraum-label-radius`: a CSS border radius. */
	radius?: string;
	/** `--graphraum-label-size`: a CSS font size, e.g. `12px`. */
	size?: string;
	/** `--graphraum-label-weight`: a CSS font weight, e.g. `500`. */
	weight?: string;
}

/** The look of a graph beyond the colours in `theme`. A preset is one of these. */
export interface GraphraumStyle {
	edge: {
		/** Arrowhead size as a multiple of edge width, for edges that set no `markerSize`. */
		markerSize: number;
	};
	label: GraphraumLabelStyle;
	node: {
		/** Stroke width in world units for nodes that set no `strokeWidth`. */
		strokeWidth: number;
	};
	theme: GraphraumTheme;
}

/**
 * What `style` and `setStyle` accept: every group and field optional, merged onto the current look, so
 * fields you leave out keep their value. A preset sets them all. Label fields become
 * `--graphraum-label-*` custom properties on the container. Only uniforms, visible-node instance
 * values and edge instances are rewritten; no buffers are rebuilt. Invalid values throw and change nothing.
 */
export type GraphraumStyleInput = { [Group in keyof GraphraumStyle]?: Partial<GraphraumStyle[Group]> };

/** Presets in `graphraumStylePresets` from `@yggy-tech/graphraum/styles`. */
export type GraphraumStyleName = "blueprint" | "classicDark" | "classicLight" | "neutral";

export interface GraphraumTheme {
	background: GraphraumBackground;
	/** Color of edges dimmed with `setEdgeState("dimmed", ids)`. Selected edges stay selected. */
	dimmedEdge: GraphraumColor;
	/** Opacity cap (0..1) for dimmed edges; an edge that is already fainter keeps its own opacity. */
	dimmedEdgeOpacity: number;
	dimmedNode: GraphraumColor;
	edge: GraphraumColor;
	edgeOpacity: number;
	edgeWidth: number;
	/** How edge ends meet nodes. Default `boundary`. */
	endpointAttach: "boundary" | "center";
	focusedNode: GraphraumColor;
	hoveredNode: GraphraumColor;
	node: GraphraumColor;
	nodeStroke: GraphraumColor;
	selectedEdge: GraphraumColor;
	selectedNode: GraphraumColor;
}

/** Discriminated pick result. Nodes win over edges when both intersect the pointer. */
export type GraphraumPickHit = { kind: "edge"; id: string } | { kind: "node"; id: string };

/** `linear`, cubic `easeIn` / `easeOut` / `easeInOut`, or a function from progress 0..1 to eased 0..1. */
export type GraphraumEasing = "easeIn" | "easeInOut" | "easeOut" | "linear" | ((t: number) => number);

/** How depth of field animates focus moves and blur fades. */
export interface GraphraumDepthOfFieldTransition {
	/** Default 400; 0 jumps. `prefers-reduced-motion: reduce` always jumps. */
	durationMs?: number;
	/** Default `"easeInOut"`. */
	easing?: GraphraumEasing;
}

/**
 * How the focus effect blurs: `"depth"` blurs by distance from the focal plane (3D only), `"radial"`
 * keeps the selection and its neighbours crisp and blurs the rest by screen distance from the
 * selection (2D and 3D).
 */
export type GraphraumFocusMode = "depth" | "radial";

/**
 * Opt-in focus blur. The default `"depth"` mode is a 3D depth of field. The focal plane follows the selection, so selected nodes stay sharp and
 * the rest of the graph blurs with its distance from them, in front and behind, like a thin lens:
 * the closer the camera is to the focus, the shallower the depth of field. A no-op in 2D. See
 * `Graphraum.setDepthOfField`.
 */
export interface GraphraumDepthOfFieldOptions {
	/** Default `false`. While disabled no extra passes or render targets exist. Toggling fades the blur. */
	enabled?: boolean;
	/**
	 * Default `"depth"`. `"radial"` leaves the selected, focused and hovered nodes and their one-hop
	 * neighbours crisp, with the edges between them, and blurs everything else (including edges) more
	 * the farther it is from the selection on screen. It works in 2D and 3D, ignores `focus`,
	 * `strength`, `nearStrength`, `minBlur`, `nearDistance` and `farDistance`, and uses `maxBlur` as the
	 * largest blur.
	 */
	mode?: GraphraumFocusMode;
	/** Radial mode: radius in viewport heights around the selection that stays crisp. Default 0.15. */
	innerRadius?: number;
	/** Radial mode: radius in viewport heights at which the blur reaches `maxBlur`. Default 0.65. */
	outerRadius?: number;
	/**
	 * Radial mode: darken toward the viewport edges, fading with the focus. In a dark theme it
	 * darkens the background tone, in a light theme it dims toward it. Default `false`.
	 */
	vignette?: boolean;
	/** Radial mode: vignette strength, 0..1. Default 0.35. */
	vignetteStrength?: number;
	/**
	 * `"selection"` (default) focuses the mean position of the selected nodes and fades the blur out
	 * when nothing is selected. A number fixes the focal plane at that camera distance in world units.
	 */
	focus?: "selection" | number;
	/**
	 * Aperture, 0..1, default 0.5. A surface blurs by `strength * 24 * |d - f| / d` CSS pixels, where
	 * `d` is its camera distance and `f` the focal distance, clamped to `maxBlur`.
	 */
	strength?: number;
	/**
	 * Aperture for surfaces between the camera and the focus, 0..1. Defaults to `strength`. Set it
	 * above `strength` (with a larger `maxBlur`) to melt the foreground while the background behind
	 * the focus keeps the softer `strength` blur.
	 */
	nearStrength?: number;
	/** Largest blur radius in CSS pixels. Default 12. */
	maxBlur?: number;
	/** Blur radii below this many CSS pixels render sharp, which widens the in-focus band. Default 0. */
	minBlur?: number;
	/** Camera-to-focus distance in world units up to which `strength` applies fully. Default 0. */
	nearDistance?: number;
	/** Camera-to-focus distance in world units at which the blur has faded out. Default `Infinity` (no fade). */
	farDistance?: number;
	/** Animation for focus moves between selections and for blur fades. */
	transition?: GraphraumDepthOfFieldTransition;
}

/** Options for one `Graphraum.setDepthOfField` call. */
export interface GraphraumDepthOfFieldUpdate {
	/** Default `true`: fade the blur to the new strength over the transition. `false` jumps. */
	animate?: boolean;
}

/**
 * `off`: disabled. `inactive`: enabled with nothing to blur (2D mode, or no selection with
 * `focus: "selection"`), so frames render directly. `active`: the last frame ran the blur passes.
 * `unsupported`: enabled, but the WebGL context cannot run it, so frames render directly.
 */
export type GraphraumDepthOfFieldStatus = "active" | "inactive" | "off" | "unsupported";

/**
 * Opt-in focus lens: nodes near the center of the canvas draw larger and nodes toward its edge
 * draw smaller, like an app grid on a watch. Positions never change, only drawn size, label
 * opacity and, in 2D, which node draws on top. Works in 2D and 3D; in 3D the distance is measured
 * on screen, so depth cues and lighting are untouched. See `Graphraum.setFocusLens`.
 */
export interface GraphraumFocusLensOptions {
	/** Size factor at the exact center. Default 2. */
	centerScale?: number;
	/**
	 * Share of the gap to the target size closed each frame, above 0 and at most 1. Default 0.35. A
	 * viewer who prefers reduced motion gets the target at once.
	 */
	easing?: number;
	/** Size factor at `reach` and beyond. Default 0.75. */
	edgeScale?: number;
	/** Default `false`. While disabled nodes draw at their own size and the lens costs nothing. */
	enabled?: boolean;
	/** Width of the label fade-in, as a fraction of the size gain `centerScale - 1`. Default 0.35. */
	labelRamp?: number;
	/**
	 * Where labels start to show, as a fraction of the size gain `centerScale - 1`: a label is
	 * transparent until the size factor passes `1 + (centerScale - 1) * labelThreshold`. Default 0.45.
	 */
	labelThreshold?: number;
	/** Distance from the center at which the lens reaches `edgeScale`, as a fraction of the shorter canvas side. Default 0.5. */
	reach?: number;
}

/**
 * Options for `Graphraum.setInteractionQuality`. While the camera moves and frames run slow,
 * graphraum lowers the render pixel ratio and the visible edge budget (and, in 2D, the node
 * budget) step by step; a short rest restores full quality in one frame. Data never changes.
 */
export interface GraphraumInteractionQualityOptions {
	/** Default `false`. */
	enabled?: boolean;
	/** Rest time in milliseconds after the last camera change before full quality returns. Default 200. */
	idleMs?: number;
	/** Frame time in milliseconds the camera should hold; slower frames lower quality. Default 25. */
	targetFrameMs?: number;
}

/**
 * Options for the far look, which eases in only when nodes shrink on screen, from wheel zoom or
 * fit alike. Dark backgrounds get a soft additive glow per node. Light ones get "ink on paper": a
 * soft multiply halo, colours muted a little toward their luminance and thin grey edges.
 */
export interface GraphraumFarLookOptions {
	/** Node width in CSS pixels at and below which the look is at full strength. Default 3. */
	farPixels?: number;
	/** Node width in CSS pixels at and above which the look is off. Default 10. */
	nearPixels?: number;
	/** Peak halo opacity at full effect, 0 to 1. Default 0.2. */
	strength?: number;
}

/** The quality tier in effect: `full` when the camera rests or the option is off. */
export type GraphraumInteractionQuality = "full" | "minimal" | "reduced";

/** What starts the edge flow: a hovered node, a selected node, either, or nothing. */
export type GraphraumFlowTrigger = "both" | "hover" | "off" | "select";

/**
 * Which way the dots travel. `relation` follows each edge from its source to its target. `outward`
 * and `inward` are relative to the focused node: away from it or toward it. An edge between two
 * focused nodes, or between two nodes at the same distance from the focus, keeps the relation direction.
 */
export type GraphraumFlowDirection = "inward" | "outward" | "relation";

/**
 * Opt-in edge flow: small dots travel along the edges of a hovered or selected node, so a relation
 * reads as something that moves from one node to another. Dots follow the drawn edge path, curved
 * ones included, in 2D and 3D. It is one extra instanced draw call, only while a node is in focus;
 * with nothing in focus, or `on: "off"`, it costs no draw call and no animation frames. Dots are plain
 * discs in the edge's colour, fade in and out over the first and last fifth of the edge, and leave the
 * dimming of other edges and nodes as it is. With `prefers-reduced-motion: reduce` they stand still,
 * evenly spaced. See `Graphraum.setFlow`.
 */
export interface GraphraumFlowOptions<EdgeAttributes = undefined> {
	/** Default `"off"`: consumers opt in. `"both"` flows for the hovered and the selected nodes. */
	on?: GraphraumFlowTrigger;
	/**
	 * How far the flow reaches from a selected node: `1` is its own edges, `2` adds the edges of its
	 * neighbours, with fainter (0.35 instead of 0.7 alpha) and slower (0.55x) dots. A hovered node
	 * always flows at depth 1. Default 1.
	 */
	depth?: 1 | 2;
	/** Default `"relation"`. */
	direction?: GraphraumFlowDirection;
	/**
	 * Dot speed. `1` is about 60 CSS pixels per second on screen, in 2D and, measured at the focused
	 * edges, in 3D. Positive and at most 10. Default 0.5.
	 */
	speed?: number;
	/** Dots per edge, a whole number from 1 to 32. Default 5. */
	density?: number;
	/**
	 * Dot diameter in CSS pixels, or `"auto"` (default): twice the edge's drawn width, but at least
	 * 2 pixels. A number is at most 64.
	 */
	dotSize?: number | "auto";
	/**
	 * `"evidence"` scales each edge's dots by its weight (see `weight`): 0.5x to 1.5x the density and
	 * 0.7x to 1.3x the speed, with an edge without a weight in the middle. Default `"none"`.
	 */
	weightBy?: "evidence" | "none";
	/**
	 * Reads an edge's evidence weight for `weightBy: "evidence"`, 0..1. Return `undefined` for none.
	 * Default: the edge's `weight` field.
	 */
	weight?: (edge: Readonly<GraphraumEdge<EdgeAttributes>>) => number | undefined;
	/**
	 * The most edges that animate at once, from 1 to 5000. Nearer edges win (the focused node's own
	 * before its neighbours'), then heavier ones with `weightBy: "evidence"`. Default 400.
	 */
	maxEdges?: number;
}

export interface GraphraumOptions<NodeAttributes = undefined, EdgeAttributes = undefined> {
	antialias?: boolean;
	/** Opt-in 3D depth of field; off by default. Change it later with `setDepthOfField`. */
	depthOfField?: GraphraumDepthOfFieldOptions;
	/** The 2D far look; on by default and `false` turns it off. Change it later with `setFarLook`. */
	farLook?: GraphraumFarLookOptions | false;
	/** Opt-in focus lens; off by default. Change it later with `setFocusLens`. */
	focusLens?: GraphraumFocusLensOptions;
	/** Opt-in edge flow on hover or selection; off by default. Change it later with `setFlow`. */
	flow?: GraphraumFlowOptions<EdgeAttributes>;
	/** Opt-in lower quality while the camera moves; off by default. Change it later with `setInteractionQuality`. */
	interactionQuality?: GraphraumInteractionQualityOptions;
	/** Scene options; see `Graphraum.setScene`. */
	scene?: GraphraumSceneOptions;
	maxVisibleEdges?: number;
	maxVisibleNodes?: number;
	maxPixelRatio?: number;
	mode?: GraphraumMode;
	/** Named preset (`"dark"` / `"light"`) or a partial override merged onto dark. */
	theme?: Partial<GraphraumTheme> | GraphraumThemeName;
	/** Look beyond colours, applied after `theme`; see `setStyle`. Omitted: today's look. */
	style?: GraphraumStyleInput;
	viewportCulling?: boolean;
	viewportOverscan?: number;
	visuals?: GraphraumVisualMapper<NodeAttributes, EdgeAttributes>;
}

/** Options for `Graphraum.setAutoOrbit`. */
export interface GraphraumAutoOrbitOptions {
	/** Orbit speed in radians per second. Must be above 0 and at most 2. Defaults to 0.07 (about 90 seconds per turn). */
	speed?: number;
	/** Idle time in milliseconds after a pointer, wheel or key interaction before the orbit resumes. Defaults to 3000. */
	resumeAfterMs?: number;
}

/** Options for `Graphraum.flyTo`. */
export interface GraphraumFlyToOptions {
	/** Nodes to frame, as `fitView({ nodeIds })` frames them. Unknown IDs are ignored. Omitted: every drawn node. */
	nodeIds?: readonly string[];
	/** Flight time in milliseconds. 0 jumps. Defaults to 1200. */
	durationMs?: number;
	/** Multiplies the fitted 3D camera distance or 2D visible height; above 1 leaves air around the nodes. Defaults to 1. */
	distanceScale?: number;
}

/** `off`: not enabled. `active`: orbiting with a running frame loop. `paused`: enabled but stopped by interaction, a hidden tab or an off-screen canvas. */
export type GraphraumAutoOrbitStatus = "active" | "off" | "paused";

export interface GraphraumDiagnostics {
	aggregatedNodeClusters: number;
	autoOrbit: GraphraumAutoOrbitStatus;
	cpuFrameMilliseconds: number;
	depthOfField: GraphraumDepthOfFieldStatus;
	/** Edge depth in effect for the last frame: `scene` only in 3D with `scene.edgeDepth: "scene"`. */
	edgeDepth: GraphraumEdgeDepth;
	/** Shading in effect: `flat` in 2D whatever `scene.shading` says. */
	shading: GraphraumShading;
	gpuFrameMilliseconds: number | null;
	gpuDrawCalls: number;
	gpuGeometries: number;
	gpuTextures: number;
	/** `full`, or the lowered tier while the camera moves under `interactionQuality`. */
	interactionQuality: GraphraumInteractionQuality;
	lodLevel: "density" | "detail" | "overview";
	pickingStrategy: "raycaster-3d" | "spatial-grid-2d";
	/** Edges painted in a host colour by `setEdgeColors`. */
	coloredEdges: number;
	dimmedEdges: number;
	/** Dots the edge flow draws in the last frame; 0 when it is off or nothing is in focus. */
	flowDots: number;
	/** Edges the flow animates in the last frame. */
	flowEdges: number;
	selectedEdges: number;
	selectedNodes: number;
	/** Overview edges left out because they cover under a pixel on screen (2D; 0 in 3D and under the budget). */
	subPixelEdgesSkipped: number;
	totalEdges: number;
	totalNodes: number;
	visibleEdgeCandidates: number;
	visibleEdgeMarkers: number;
	visibleEdgeSegments: number;
	visibleEdges: number;
	/** Glow halo instances in the final frame (at most 256; 0 in the density LOD tier). */
	visibleGlowNodes: number;
	visibleNodes: number;
	visibleNodeCandidates: number;
}
