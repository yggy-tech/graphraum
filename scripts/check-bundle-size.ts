// Fails when the published bundle grows past its budget. Raise a budget on purpose, in the same PR
// that explains the growth; three.js stays a peer and is not counted. An entry counts together with
// the local chunks it imports, so code shared between entries still counts against the main entry.
import { appendFileSync } from "node:fs";
import { dirname, join } from "node:path";

// 64 000 since lit and toon shading (#165): the light shader and scene option validation.
// 66 000 since layout styles (#191): edge-t, plus room for the planned styles in #170, #192 and #193.
// 70 000 since the focus lens: the per-frame size pass, lens-aware picking, label opacity and its option checks.
// 1 500 for the styles entry (#203): four presets as plain objects, kept out of the main bundle.
// 4 500 for the layout-start entry (#193): pivot MDS, kept out of the main entry (3.3 KiB when added).
// 56 000 since the published JS drops comments (the .d.ts keeps them): 52.8 KiB with the focus lens, style presets and pivot MDS start at that change.
// 1 500 for the icons entry (#208): the atlas builder and the Phosphor helper, 1.2 KiB at that change.
// Main entry 49.1 KiB after the force layout moved to the layout entry; 56 000 left as room.
// 7 500 for the layout entry: force layout, styles, clusters, anchors and warm start, 5.9 KiB when split out.
// 8 200 for the lod entry (#229): cluster tree, cut and the attach layer, 7.6 KiB when added; kept out of the main bundle.
// 12 800 for the lod entry since glyph colours, count labels, click to zoom and the split and merge animation: 12.2 KiB at that change.
// 56 900 for the main entry: the node blend attribute and shader (about 0.5 KiB, for cluster LOD glyph colours) took it to 56 571 bytes, with a small margin. A split of the main bundle is planned.
// 15 400 for the lod entry since opening huge graphs (worker client, two-step tree build, typed-array source): 14.7 KiB at that change, 12.2 KiB before.
// 57 300 for the main entry: edge buffers now grow on demand (resize, shrink and a lazy edge id map), 55.7 KiB at that change.
// 10 500 for the layout-multilevel entry: the force layout chunk it shares with layout (5.9 KiB) plus coarsening and level refinement (3.0 KiB).
// 14 000 for the layout-multilevel entry since parallel refinement and the changed-groups warm start: 13.3 KiB at that change (region split, worker pool, exchange, warm start), 0.4 KiB of margin.
// 7 800 for the layout-multilevel-worker entry (the region worker): the shared force layout chunk plus 0.9 KiB of its own, 7.3 KiB at that change. It loads in the workers, not on the page.
// 61 500 for the main entry since the radial focus blur: its two shaders, the crisp layer, option checks and the pass, 4.2 KiB gzip over the 56 653 bytes before (60 953 now). It joins depth of field, so a split of the main bundle is the way to win this back.
// 62 400 for the main entry since streamed nodes grow in (enter timing, per-frame growth over the lens attribute), 60.5 KiB at that change.
// 16 800 for the lod entry since the layer moves to a grown tree (update, member vote, glide tracks), 16.0 KiB at that change.
// 65 000 for the main entry since the far look and the shared view scale: the halo layer, its shaders and uniforms, the muted node colours, thin grey edges and option checks, 2.3 KiB gzip over the 61 526 bytes before.
// 71 000 for the main entry since the edge flow: the path-walking dot shader, the active-edge selection, polyline building and option checks, 5.7 KiB gzip over the 62.9 KiB before (68.6 KiB now). The flow is opt-in; loading it on demand is the way to win this back if the main bundle has to shrink.
const BUDGETS = [
	{ file: "dist/index.js", gzipBytes: 71_000 },
	{ file: "dist/styles.js", gzipBytes: 1_500 },
	{ file: "dist/layout.js", gzipBytes: 7_500 },
	{ file: "dist/layout-start.js", gzipBytes: 4_500 },
	{ file: "dist/lod.js", gzipBytes: 16_800 },
	{ file: "dist/layout-multilevel.js", gzipBytes: 14_000 },
	{ file: "dist/layout-multilevel-worker.js", gzipBytes: 7_800 },
	{ file: "dist/icons.js", gzipBytes: 1_500 },
];

const LOCAL_IMPORT = /\bfrom\s*["'](\.\/[^"']+\.js)["']/g;

/** The entry plus every local chunk it imports, each counted once. */
async function bundleOf(entry: string): Promise<Uint8Array> {
	const seen = new Set<string>();
	const parts: Uint8Array[] = [];
	async function visit(file: string) {
		if (seen.has(file)) return;
		seen.add(file);
		const source = Bun.file(file);
		if (!(await source.exists())) throw new Error(`${file} is missing. Run \`bun run build\` first.`);
		const text = await source.text();
		parts.push(new TextEncoder().encode(text));
		for (const [, chunk] of text.matchAll(LOCAL_IMPORT)) await visit(join(dirname(file), chunk ?? ""));
	}
	await visit(entry);
	return Buffer.concat(parts);
}

const kib = (bytes: number) => `${(bytes / 1024).toFixed(1)} KiB`;
const rows: string[] = [];
let failed = false;

for (const { file, gzipBytes } of BUDGETS) {
	const bytes = await bundleOf(file);
	const gzip = Bun.gzipSync(bytes).length;
	const over = gzip > gzipBytes;
	failed ||= over;
	rows.push(
		`| \`${file}\` | ${kib(bytes.length)} | ${kib(gzip)} | ${kib(gzipBytes)} | ${over ? "over budget" : "ok"} |`,
	);
}

const table = ["| File | Raw | Gzip | Budget (gzip) | Status |", "| --- | --- | --- | --- | --- |", ...rows].join("\n");
console.log(table);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Bundle size\n\n${table}\n`);
if (failed) {
	console.error("Bundle over budget. Shrink it, or raise the budget in scripts/check-bundle-size.ts and say why.");
	process.exit(1);
}
