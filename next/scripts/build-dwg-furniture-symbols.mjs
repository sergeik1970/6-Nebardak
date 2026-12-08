// Builds the drawing sheets' furniture symbols from the designer's DWG library.
//
//   node scripts/build-dwg-furniture-symbols.mjs [--debug]
//
// Source: «Мебель набор.dwg» (AutoCAD 2018), kept out of git in next/.dwg-source/.
// The DWG is first converted to JSON there with @mlightcad/libredwg-web:
//
//   cd next/.dwg-source && npm install && node dump.mjs mebel-nabor.dwg   # writes db.json
//
// The library's pieces are loose entities (no blocks) on the layer «10. меб Итог».
// This script groups them into pieces by spatial clustering, leaves out the
// labels and dimensions (but reads each piece's true width and depth off its
// dimensions), turns every piece so its wall side is at the top (the catalogue's
// 0°: `backEdge: "top"` in assets.ts) and writes it as SVG path data in a local
// millimetre frame, rounded to 1 mm:
//
//   src/shared/lib/furniture-planner/dwg-furniture-symbols.json
//
// With --debug it also writes clusters.svg and symbols.svg (a contact sheet)
// to .dwg-source/ for checking by eye.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceDir = path.join(projectRoot, ".dwg-source");
const outputPath = path.join(
    projectRoot,
    "src/shared/lib/furniture-planner/dwg-furniture-symbols.json",
);
const LAYER = "10. меб Итог";
const DEBUG = process.argv.includes("--debug");

/* Geometry ---------------------------------------------------------------- */

// Every entity becomes a list of runs; a run is a start point and segments,
// each a line or a circular arc (DWG sense: counter-clockwise when `ccw`).
const TAU = Math.PI * 2;
const pt = (p) => ({ x: p.x, y: p.y });

const arcRun = (c, r, a0, a1) => {
    let sweep = a1 - a0;
    while (sweep <= 0) sweep += TAU;
    const at = (a) => ({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });
    if (sweep >= TAU - 1e-6) {
        // A full circle: two halves, since one SVG arc cannot close on itself.
        return {
            start: at(a0),
            segs: [
                { to: at(a0 + Math.PI), r, ccw: true, large: false, c },
                { to: at(a0), r, ccw: true, large: false, c },
            ],
        };
    }
    return { start: at(a0), segs: [{ to: at(a1), r, ccw: true, large: sweep > Math.PI, c }] };
};

const bulgeSeg = (p, q, bulge) => {
    if (!bulge) return { to: pt(q) };
    const theta = 4 * Math.atan(Math.abs(bulge));
    const chord = Math.hypot(q.x - p.x, q.y - p.y);
    const r = chord / (2 * Math.sin(theta / 2));
    // Centre: left of the chord for a counter-clockwise (positive) bulge.
    const mx = (p.x + q.x) / 2;
    const my = (p.y + q.y) / 2;
    const h = r * Math.cos(theta / 2);
    const nx = -(q.y - p.y) / chord;
    const ny = (q.x - p.x) / chord;
    const side = bulge > 0 ? 1 : -1;
    const c = { x: mx + side * nx * h, y: my + side * ny * h };
    return { to: pt(q), r, ccw: bulge > 0, large: theta > Math.PI, c };
};

const deBoor = (k, i, x, t, c, p) => {
    const d = [];
    for (let j = 0; j <= p; j++) d.push({ ...c[j + i - p] });
    for (let r = 1; r <= p; r++)
        for (let j = p; j >= r; j--) {
            const a = (x - t[j + i - p]) / (t[j + 1 + i - r] - t[j + i - p]);
            d[j] = { x: (1 - a) * d[j - 1].x + a * d[j].x, y: (1 - a) * d[j - 1].y + a * d[j].y };
        }
    return d[p];
};

const splinePoints = (e) => {
    const p = e.degree;
    const t = e.knots;
    const c = e.controlPoints;
    if (!c?.length) return (e.fitPoints ?? []).map(pt);
    const lo = t[p];
    const hi = t[t.length - p - 1];
    const out = [];
    const steps = Math.max(24, c.length * 8);
    for (let s = 0; s <= steps; s++) {
        const x = lo + ((hi - lo) * s) / steps;
        let k = p;
        while (k < t.length - p - 2 && x >= t[k + 1]) k++;
        out.push(deBoor(k, k, x, t, c, p));
    }
    return out;
};

const ellipsePoints = (e) => {
    const c = e.center;
    const mx = e.majorAxisEndPoint.x;
    const my = e.majorAxisEndPoint.y;
    const a = Math.hypot(mx, my);
    const b = a * e.axisRatio;
    const rot = Math.atan2(my, mx);
    let a0 = e.startAngle;
    let a1 = e.endAngle;
    while (a1 <= a0) a1 += TAU;
    const steps = Math.max(16, Math.round(((a1 - a0) / TAU) * 64));
    const out = [];
    for (let s = 0; s <= steps; s++) {
        const u = a0 + ((a1 - a0) * s) / steps;
        const x = a * Math.cos(u);
        const y = b * Math.sin(u);
        out.push({
            x: c.x + x * Math.cos(rot) - y * Math.sin(rot),
            y: c.y + x * Math.sin(rot) + y * Math.cos(rot),
        });
    }
    return out;
};

const polyRun = (points) => ({ start: points[0], segs: points.slice(1).map((to) => ({ to })) });

const entityRuns = (e) => {
    switch (e.type) {
        case "LINE":
            return [polyRun([pt(e.startPoint), pt(e.endPoint)])];
        case "LWPOLYLINE": {
            const v = e.vertices;
            if (!v?.length) return [];
            // DWG keeps "closed" in bit 512 (0x200); DXF in bit 1.
            const closed = (e.flag & 1) === 1 || (e.flag & 512) === 512;
            const segs = [];
            for (let i = 1; i < v.length; i++) segs.push(bulgeSeg(v[i - 1], v[i], v[i - 1].bulge));
            if (closed && v.length > 1)
                segs.push(bulgeSeg(v[v.length - 1], v[0], v[v.length - 1].bulge));
            return [{ start: pt(v[0]), segs, closed }];
        }
        case "ARC":
            return [arcRun(e.center, e.radius, e.startAngle, e.endAngle)];
        case "CIRCLE":
            return [arcRun(e.center, e.radius, 0, TAU)];
        case "ELLIPSE":
            return [polyRun(ellipsePoints(e))];
        case "SPLINE":
            return [polyRun(splinePoints(e))];
        case "INSERT": {
            // A block placed in the drawing (the chair seats' buttons): its own
            // entities, scaled, turned and moved to where it stands.
            const block = blockEntities.get(e.name) ?? [];
            const sx = e.xScale || 1;
            const sy = e.yScale || sx;
            const r = e.rotation || 0;
            const at = (p) => {
                const x = p.x * sx;
                const y = p.y * sy;
                return {
                    x: e.insertionPoint.x + x * Math.cos(r) - y * Math.sin(r),
                    y: e.insertionPoint.y + x * Math.sin(r) + y * Math.cos(r),
                };
            };
            const moveRun = (run) => ({
                ...run,
                start: at(run.start),
                segs: run.segs.map((seg) => ({
                    ...seg,
                    to: at(seg.to),
                    ...(seg.r ? { r: seg.r * Math.abs(sx), c: at(seg.c) } : {}),
                })),
            });
            return block.flatMap((inner) => entityRuns(inner).map(moveRun));
        }
        default:
            return [];
    }
};

/** Points along a run, arcs sampled, for bounds and nearness. */
const runPoints = (run) => {
    const out = [run.start];
    let from = run.start;
    for (const s of run.segs) {
        if (s.r && s.c) {
            let a0 = Math.atan2(from.y - s.c.y, from.x - s.c.x);
            let a1 = Math.atan2(s.to.y - s.c.y, s.to.x - s.c.x);
            if (s.ccw) while (a1 <= a0) a1 += TAU;
            else while (a1 >= a0) a1 -= TAU;
            const steps = Math.max(4, Math.ceil(Math.abs(a1 - a0) / 0.2));
            for (let i = 1; i <= steps; i++) {
                const a = a0 + ((a1 - a0) * i) / steps;
                out.push({ x: s.c.x + s.r * Math.cos(a), y: s.c.y + s.r * Math.sin(a) });
            }
        } else out.push(s.to);
        from = s.to;
    }
    return out;
};

const boundsOf = (points) => {
    const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (const p of points) {
        b.minX = Math.min(b.minX, p.x);
        b.minY = Math.min(b.minY, p.y);
        b.maxX = Math.max(b.maxX, p.x);
        b.maxY = Math.max(b.maxY, p.y);
    }
    return b;
};
const unite = (a, b) => ({
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
});
const near = (a, b, tol) =>
    a.minX - tol <= b.maxX &&
    b.minX - tol <= a.maxX &&
    a.minY - tol <= b.maxY &&
    b.minY - tol <= a.maxY;
const inside = (b, r) =>
    b.minX >= r.minX && b.maxX <= r.maxX && b.minY >= r.minY && b.maxY <= r.maxY;

/* Source ------------------------------------------------------------------ */

const db = JSON.parse(await readFile(path.join(sourceDir, "db.json"), "utf8"));
const blockEntities = new Map(
    (db.tables?.BLOCK_RECORD?.entries ?? []).map((block) => [block.name, block.entities ?? []]),
);
const owner = db.entities.find((e) => e.layer === LAYER).ownerBlockRecordSoftId;
const modelSpace = db.entities.filter(
    (e) => e.layer === LAYER && e.ownerBlockRecordSoftId === owner,
);

const shapes = modelSpace
    .map((e, index) => {
        const runs = entityRuns(e);
        if (!runs.length) return null;
        const points = runs.flatMap(runPoints);
        return { index, handle: e.handle, type: e.type, runs, points, bounds: boundsOf(points) };
    })
    .filter(Boolean);

const dimensions = modelSpace
    .filter((e) => e.type === "DIMENSION")
    .map((e) => {
        const a = e.subDefinitionPoint1;
        const b = e.subDefinitionPoint2;
        const angle = e.rotationAngle ?? 0;
        // Rotated dimensions measure along their angle; aligned ones along a→b.
        const horizontal =
            e.subclassMarker === "AcDbAlignedDimension"
                ? Math.abs(b.x - a.x) >= Math.abs(b.y - a.y)
                : Math.abs(Math.sin(angle)) < 0.5;
        return {
            handle: e.handle,
            measurement: e.measurement,
            // The figure the designer shows: a text override ("2700" over 2703 drawn) wins.
            value: Number(
                (e.text || "<>").replace("<>", String(Math.round(e.measurement))).replace(/D/g, ""),
            ),
            horizontal,
            from: horizontal ? Math.min(a.x, b.x) : Math.min(a.y, b.y),
            to: horizontal ? Math.max(a.x, b.x) : Math.max(a.y, b.y),
            a: pt(a),
            b: pt(b),
            line: pt(e.definitionPoint),
            text: pt(e.textPoint),
            // The dimension line's direction: along a→b for an aligned one.
            direction:
                e.subclassMarker === "AcDbAlignedDimension"
                    ? (() => {
                          const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
                          return { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
                      })()
                    : { x: Math.cos(angle), y: Math.sin(angle) },
        };
    });

const labels = modelSpace
    .filter((e) => e.type === "MTEXT")
    .map((e) => ({ text: e.text.replace(/\P/g, " ").trim(), at: pt(e.insertionPoint) }));

/* Clustering -------------------------------------------------------------- */

// Entities whose bounds come within TOUCH of each other belong to one piece.
const TOUCH = 15;
const parent = shapes.map((_, i) => i);
const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
for (let i = 0; i < shapes.length; i++)
    for (let j = i + 1; j < shapes.length; j++)
        if (near(shapes[i].bounds, shapes[j].bounds, TOUCH)) parent[find(i)] = find(j);
const clusterMap = new Map();
shapes.forEach((shape, i) => {
    const root = find(i);
    if (!clusterMap.has(root)) clusterMap.set(root, []);
    clusterMap.get(root).push(shape);
});
// A cluster drawn wholly inside another (a pillow on a bed) is part of it.
const grouped = [...clusterMap.values()].map((members) => ({
    members,
    bounds: members.map((m) => m.bounds).reduce(unite),
}));
const area = (b) => (b.maxX - b.minX) * (b.maxY - b.minY);
grouped.sort((a, b) => area(b.bounds) - area(a.bounds));
const merged = [];
for (const cluster of grouped) {
    const host = merged
        .filter((other) => inside(cluster.bounds, other.bounds))
        .sort((a, b) => area(a.bounds) - area(b.bounds))[0];
    if (host) host.members.push(...cluster.members);
    else merged.push({ ...cluster, members: [...cluster.members] });
}
const clusters = merged
    .sort((a, b) => b.bounds.maxY - a.bounds.maxY || a.bounds.minX - b.bounds.minX)
    .map((cluster, id) => ({ id, ...cluster }));

/* Debug: the clusters over the whole library ------------------------------ */

const svgArcPath = (runs, map) =>
    runs
        .map((run) => {
            const s = map(run.start);
            let d = `M${s.x.toFixed(0)} ${s.y.toFixed(0)}`;
            for (const seg of run.segs) {
                const to = map(seg.to);
                d += seg.r
                    ? `A${seg.r.toFixed(0)} ${seg.r.toFixed(0)} 0 ${seg.large ? 1 : 0} ${seg.ccw ? 0 : 1} ${to.x.toFixed(0)} ${to.y.toFixed(0)}`
                    : `L${to.x.toFixed(0)} ${to.y.toFixed(0)}`;
            }
            return d + (run.closed ? "Z" : "");
        })
        .join("");

if (DEBUG && process.argv.includes("--clusters")) {
    const all = clusters.map((c) => c.bounds).reduce(unite);
    const flip = (p) => ({ x: p.x, y: -p.y });
    const body = clusters
        .map((c) => {
            const d = c.members.map((m) => svgArcPath(m.runs, flip)).join("");
            const b = c.bounds;
            return `<path d="${d}"/><rect x="${b.minX}" y="${-b.maxY}" width="${b.maxX - b.minX}" height="${b.maxY - b.minY}" stroke="#09f" stroke-width="8"/><text x="${b.minX}" y="${-b.maxY - 20}" font-size="160" fill="#c00" stroke="none">${c.id}</text>`;
        })
        .join("");
    const dims = dimensions
        .map(
            (d) =>
                `<text x="${d.text.x}" y="${-d.text.y}" font-size="90" fill="#080" stroke="none">${Math.round(d.measurement)}</text>`,
        )
        .join("");
    const labelText = labels
        .map(
            (l) =>
                `<text x="${l.at.x}" y="${-l.at.y}" font-size="200" fill="#a0a" stroke="none">${l.text}</text>`,
        )
        .join("");
    const w = all.maxX - all.minX + 800;
    const h = all.maxY - all.minY + 800;
    await writeFile(
        path.join(sourceDir, "clusters.svg"),
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${all.minX - 400} ${-all.maxY - 400} ${w} ${h}" width="${Math.round(w / 8)}" height="${Math.round(h / 8)}"><rect x="${all.minX - 400}" y="${-all.maxY - 400}" width="${w}" height="${h}" fill="#fff"/><g fill="none" stroke="#000" stroke-width="10">${body}</g>${dims}${labelText}</svg>`,
    );
    console.log(
        clusters
            .map((c) => {
                const b = c.bounds;
                return `${c.id}\t${c.members.length}\t${Math.round(b.minX)},${Math.round(b.minY)}\t${Math.round(b.maxX - b.minX)}x${Math.round(b.maxY - b.minY)}`;
            })
            .join("\n"),
    );
}

if (DEBUG && process.argv.includes("--list")) {
    const [x0, y0, x1, y1] = process.argv
        .slice(process.argv.indexOf("--list") + 1, process.argv.indexOf("--list") + 5)
        .map(Number);
    const r = { minX: x0, minY: y0, maxX: x1, maxY: y1 };
    for (const s of shapes)
        if (near(s.bounds, r, 0)) {
            const b = s.bounds;
            console.log(
                s.type,
                s.handle,
                Math.round(b.minX),
                Math.round(b.minY),
                Math.round(b.maxX),
                Math.round(b.maxY),
                `${Math.round(b.maxX - b.minX)}x${Math.round(b.maxY - b.minY)}`,
            );
        }
    for (const d of dimensions)
        if (d.a.x >= x0 && d.a.x <= x1 && d.a.y >= y0 && d.a.y <= y1)
            console.log(
                "DIM",
                Math.round(d.measurement),
                d.horizontal ? "H" : "V",
                Math.round(d.from),
                Math.round(d.to),
            );
}

/* The library's pieces ------------------------------------------------------ */

// `at`: a DWG point inside the piece's cluster; `with`: more clusters that
// belong to it (a desk's chair, a dressing table's stool). `region` instead
// takes the segments inside a rectangle [x0, y0, x1, y1], for pieces drawn
// against room lines or other pieces. `exclude` drops segments in rectangles.
// `turn`: clockwise quarter turns that bring the wall side to the top.
// `frame`: "dims" reads the body off the piece's dimensions (doors and stools
// stand outside it), "bounds" (default) takes the drawn extent.
// `add`: lines [x0, y0, x1, y1, ...] in DWG coordinates, for strokes the
// designer left unfinished; `addSym` the same in the symbol's own frame (wall
// side at the top, mm from its corner), for a feature copied from a sibling.
// `dropOutline`: leaves out a closed outline around the whole piece (the
// dashed envelope of a dining group).
const sym = (definitionId, width, depth, select, options = {}) => ({
    definitionId,
    width,
    depth,
    ...select,
    ...options,
});

// A 600-deep hanging row's right end as the U wardrobe draws it: the rail to
// the side panel and the last group's right slanted hanger. The L, wardrobes
// and rows variants stop the rail 300 short and leave that hanger out.
const HANGING_END = (dy) => [
    [1693.9, 300 + dy, 2000, 300 + dy],
    [
        1872.7,
        28.6 + dy,
        1902.5,
        37.1 + dy,
        1747.1,
        571.4 + dy,
        1717.3,
        562.9 + dy,
        1872.7,
        28.6 + dy,
    ],
];

const PIECES = [
    // Storage. The wardrobes are drawn wall side up, doors swinging below.
    sym("wardrobe-small", 600, 450, { at: [-10700, 11800] }, { frame: "dims" }),
    sym("wardrobe-small", 700, 500, { at: [-7000, 10000] }, { frame: "dims" }),
    sym("wardrobe-medium", 900, 600, { at: [-7600, 11800] }, { frame: "dims" }),
    sym("wardrobe-medium", 1350, 600, { at: [-14200, 8400] }, { frame: "dims" }),
    sym("wardrobe-medium", 1500, 600, { at: [-14100, 10000] }, { frame: "dims" }),
    sym("wardrobe-large", 2000, 600, { at: [-10400, 10000] }, { frame: "dims" }),
    sym("wardrobe-corner", 890, 890, { region: [-14890, 11270, -13935, 12180] }, { frame: "dims" }),
    sym("dresser", 600, 400, { at: [-10600, 8600] }, { frame: "dims" }),
    sym("dresser", 900, 400, { at: [-8000, 8600] }, { frame: "dims" }),
    // Two book tops left open along the back line.
    sym(
        "bookcase",
        800,
        300,
        { at: [-8600, 4700] },
        {
            add: [
                [-8769.6, 4822.3, -8749.6, 4822.3],
                [-8509.6, 4822.3, -8489.6, 4822.3],
            ],
        },
    ),
    sym("walk-in-u", 2000, 1500, { at: [-13900, 6700] }),
    sym("walk-in-l", 2000, 1500, { at: [-10900, 6700] }, { addSym: HANGING_END(0) }),
    sym("walk-in-wardrobes", 2000, 1800, { at: [-8000, 6500] }, { addSym: HANGING_END(0) }),
    sym("walk-in-dressers", 2000, 1800, { at: [-13900, 4000] }),
    sym(
        "walk-in-rows",
        2000,
        2000,
        { at: [-10900, 3900] },
        { addSym: [...HANGING_END(0), ...HANGING_END(1400)] },
    ),
    sym("bedside-table", 400, 350, { region: [7880, 2890, 8295, 3272] }, { frame: "dims" }),

    // Beds: drawn headboard to the left.
    sym("single-bed", 900, 2000, { at: [11200, 10200] }, { turn: 1 }),
    sym("single-bed", 1000, 1800, { at: [11100, 11600] }, { turn: 1 }),
    // The blanket's two fold lines stop short of the mattress edge.
    sym(
        "single-bed",
        1400,
        2000,
        { at: [11200, 8800] },
        {
            turn: 1,
            add: [
                [10694.6, 8322.8, 10694.6, 8171.6],
                [10856.1, 8319.1, 10856.1, 8171.6],
            ],
        },
    ),
    sym("double-bed", 1600, 2000, { at: [11200, 6900] }, { turn: 1 }),
    sym("double-bed", 1800, 2000, { at: [11200, 4600] }, { turn: 1 }),
    sym("cradle", 650, 800, { region: [7950, 6310, 8610, 7125] }),

    // Work.
    sym("desk", 1200, 1100, { at: [-12300, -4400], with: [[-12300, -5000]] }),
    sym("desk", 1400, 1100, { at: [-10600, -4400], with: [[-10600, -5000]] }),
    sym("desk-pedestal", 1200, 1100, { at: [-7200, -4400], with: [[-7200, -5000]] }),
    sym("desk-corner-narrow", 1200, 1400, { at: [-8840, -4500] }),
    sym("desk-corner-1600", 1600, 1200, { at: [-12100, -6400] }),
    sym("desk-corner-1200", 1200, 1200, { at: [-10100, -6400] }),
    sym("desk-corner-1800", 1800, 1200, { at: [-8200, -6400] }),
    sym("desk-corner-1600-1400", 1600, 1400, { at: [-6100, -6400] }),
    sym(
        "dressing-table",
        900,
        350,
        { at: [-12400, -2700], with: [[-12430, -3126]] },
        { frame: "dims" },
    ),
    sym(
        "dressing-table",
        900,
        400,
        { at: [-11000, -2700], with: [[-11033, -3176]] },
        { frame: "dims" },
    ),
    sym(
        "dressing-table",
        1100,
        450,
        { at: [-9500, -2700], with: [[-9549, -3226]] },
        { frame: "dims" },
    ),
    sym(
        "dressing-table",
        950,
        450,
        { at: [-7950, -2700], with: [[-7956, -3226]] },
        { frame: "dims" },
    ),

    // Living room. Sofas are drawn back up.
    sym("sofa-two", 1600, 950, { at: [6100, -3400] }),
    // The right arm's inner line stops at the arm cushion; the left one runs to
    // the front edge. Both run to it, as on the 1600.
    sym(
        "sofa-two",
        1800,
        1000,
        { at: [6200, -5100] },
        { add: [[7056.2, -5557.2, 7056.2, -5630.7]] },
    ),
    sym(
        "sofa-two",
        2000,
        1000,
        { at: [8800, -5100] },
        { add: [[9756.9, -5556.3, 9756.9, -5630.6]] },
    ),
    // The DWG leaves the outer seats' front edges open on this one; drawn as
    // on its siblings, from each arm to the middle seat's foot.
    sym(
        "sofa-three",
        2200,
        950,
        { at: [6400, -13200] },
        {
            add: [
                [5408, -13690, 5964, -13690],
                [6765, -13690, 7360.3, -13691.4],
                // Small breaks: the left back seam, the right arm's line, the
                // middle back cushion's top meeting its neighbours.
                [6017.1, -12928.8, 6017.1, -12983.7],
                [7416.0, -12983.7, 7418.1, -12943.5],
                [6100.1, -12793.2, 6081.0, -12793.2],
                [6627.9, -12793.5, 6654.4, -12793.5],
            ],
        },
    ),
    sym("sofa-three", 2500, 1200, { at: [6500, -6900] }),
    sym("sofa-three", 2700, 1200, { at: [10300, -6900] }),
    sym(
        "sofa-four-left",
        2200,
        1500,
        { at: [6400, -11500] },
        // A break in the middle seat's front line, and the right arm's line.
        {
            add: [
                [6094.8, -11691.6, 6113.4, -11691.2],
                [7464.9, -10985.0, 7466.9, -10944.8],
            ],
        },
    ),
    // Folded only: the unfolded berth is the catalogue's front zone.
    sym(
        "sofa-bed",
        1400,
        1000,
        { region: [5300, -9295, 6720, -8280] },
        { add: [[6672.2, -9211.8, 6672.2, -9285.3]] },
    ),
    sym(
        "sofa-bed",
        2000,
        1000,
        { region: [7100, -9295, 9115, -8280] },
        { add: [[9048.1, -9211.8, 9048.1, -9285.3]] },
    ),
    sym("armchair", 800, 790, { at: [10600, -5000] }),
    sym("armchair", 1000, 950, { at: [11900, -5100] }, { exclude: [[11840, -4745, 11856, -4730]] }),
    sym("coffee-table", 500, 500, { at: [12044, -9908] }),
    sym("dining-round-four", 2260, 2260, { at: [25000, 10000] }, { dropOutline: true }),
    sym("dining-square-four", 2340, 2340, { at: [31300, 10000] }, { dropOutline: true }),
    sym("dining-rect-six", 3000, 2200, { at: [24900, 7300] }, { dropOutline: true }),
    sym("dining-oval-six", 2960, 2090, { at: [31300, 7300] }, { dropOutline: true }),
    sym("dining-chair", 450, 500, { region: [25740, 11580, 26210, 12095] }, { frame: "dims" }),

    // Media: the console's own outline; the screen drawn on it is the TV.
    sym("tv", 750, 100, { region: [10255, -11845, 10975, -11685] }, { noAddedDims: true }),
    // The DWG leaves every console's back edge open between its corner arcs.
    ...[
        [925, 10140, 11090, [10202.3, -11628.6, 11027.2, -11628.0]],
        [1165, 11810, 13000, [11871.4, -11624.8, 12936.4, -11628.0]],
    ].map(([width, x0, x1, back]) =>
        sym(
            "tv-console",
            width,
            400,
            { region: [x0, -12040, x1, -11620] },
            {
                exclude: [[x0 + 100, -11845, x1 - 100, -11685]],
                add: [back],
            },
        ),
    ),
    ...[
        [1325, 5374, 6699, [5423.9, -14575.7, 6648.9, -14579.0]],
        [1435, 7268, 8703, [7318.1, -14566.5, 8653.1, -14569.7]],
        [1655, 9210, 10865, [9259.9, -14566.5, 10814.8, -14569.7]],
        [1875, 11408, 13283, [11458.0, -14568.6, 13232.9, -14566.9]],
    ].map(([width, x0, x1, back]) =>
        sym(
            "tv-console",
            width,
            400,
            { region: [x0 - 10, -14990, x1 + 10, -14560] },
            {
                exclude: [[x0 + 60, -14800, x1 - 60, -14620]],
                add: [back],
            },
        ),
    ),

    // Pets and the aquarium.
    sym("litter-box", 550, 400, { at: [25200, 3600] }),
    sym("pet-bed", 1000, 750, { at: [25200, 2500] }),
    sym("aquarium", 1000, 500, { at: [25200, 1300] }),
];

/* Normalising ------------------------------------------------------------- */

const rect = ([x0, y0, x1, y1], pad = 0) => ({
    minX: Math.min(x0, x1) - pad,
    minY: Math.min(y0, y1) - pad,
    maxX: Math.max(x0, x1) + pad,
    maxY: Math.max(y0, y1) + pad,
});
const contains = (b, p) => p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY;
const clusterAt = ([x, y]) =>
    clusters
        .filter((c) => contains(c.bounds, { x, y }))
        .sort(
            (a, b) =>
                (a.bounds.maxX - a.bounds.minX) * (a.bounds.maxY - a.bounds.minY) -
                (b.bounds.maxX - b.bounds.minX) * (b.bounds.maxY - b.bounds.minY),
        )[0];

/** Splits runs into the pieces whose segments pass `keep`, each segment sampled. */
const filterRuns = (runs, keep) => {
    const out = [];
    for (const run of runs) {
        let current = null;
        let from = run.start;
        for (const seg of run.segs) {
            const points = runPoints({ start: from, segs: [seg] });
            if (points.every(keep)) {
                if (!current) {
                    current = { start: from, segs: [] };
                    out.push(current);
                }
                current.segs.push(seg);
            } else current = null;
            from = seg.to;
        }
        // A closed run kept whole stays closed.
        if (
            out.length &&
            out[out.length - 1].start === run.start &&
            out[out.length - 1].segs.length === run.segs.length
        )
            out[out.length - 1].closed = run.closed;
    }
    return out;
};

const isOutline = (shape, frame) =>
    ["LWPOLYLINE"].includes(shape.type) &&
    Math.abs(shape.bounds.minX - frame.minX) < 10 &&
    Math.abs(shape.bounds.maxX - frame.maxX) < 10 &&
    Math.abs(shape.bounds.minY - frame.minY) < 10 &&
    Math.abs(shape.bounds.maxY - frame.maxY) < 10;

const dimensionFrame = (area) => {
    const inArea = dimensions.filter((d) => contains(area, d.a) && contains(area, d.b));
    const longest = (horizontal) =>
        inArea
            .filter((d) => d.horizontal === horizontal)
            .sort((a, b) => b.measurement - a.measurement)[0];
    return { x: longest(true), y: longest(false) };
};

const round = (value) => Math.round(value);

/** A polyline [x0, y0, x1, y1, ...] as a run; a closed one repeats its first point last. */
const lineRun = (line, toDwg) => {
    const points = [];
    for (let i = 0; i + 1 < line.length; i += 2) points.push(toDwg(line[i], line[i + 1]));
    return polyRun(points);
};

const buildPiece = (piece) => {
    let runs;
    let area;
    if (piece.region) {
        area = rect(piece.region);
        const keep = (p) => contains(rect(piece.region, 2), p);
        runs = shapes.flatMap((shape) => filterRuns(shape.runs, keep));
    } else {
        const picked = [piece.at, ...(piece.with ?? [])].map((at) => {
            const cluster = clusterAt(at);
            if (!cluster) throw new Error(`${piece.definitionId}: no cluster at ${at}`);
            return cluster;
        });
        area = picked.map((c) => c.bounds).reduce(unite);
        const members = picked
            .flatMap((c) => c.members)
            .filter((m) => !(piece.dropOutline && isOutline(m, area)));
        runs = members.flatMap((m) => m.runs.map((run) => ({ ...run })));
    }
    if (piece.exclude) {
        const out = piece.exclude.map((r) => rect(r));
        runs = runs.flatMap((run) => filterRuns([run], (p) => !out.some((r) => contains(r, p))));
    }
    for (const line of piece.add ?? []) runs.push(lineRun(line, (x, y) => ({ x, y })));
    if (!runs.length) throw new Error(`${piece.definitionId} ${piece.width}: nothing selected`);
    const drawn = boundsOf(runs.flatMap(runPoints));
    let frame = piece.dropOutline ? area : drawn;
    if (piece.frame === "dims") {
        const dims = dimensionFrame(rect([area.minX, area.minY, area.maxX, area.maxY], 60));
        frame = {
            minX: dims.x ? dims.x.from : drawn.minX,
            maxX: dims.x ? dims.x.to : drawn.maxX,
            minY: dims.y ? dims.y.from : drawn.minY,
            maxY: dims.y ? dims.y.to : drawn.maxY,
        };
    }
    // Lines given in the symbol's own frame (wall side up, mm from its corner).
    for (const line of piece.addSym ?? [])
        runs.push(lineRun(line, (x, y) => ({ x: frame.minX + x, y: frame.maxY - y })));
    // DWG y runs up, a sheet's down: flip, then turn the wall side to the top.
    const W = frame.maxX - frame.minX;
    const H = frame.maxY - frame.minY;
    const turn = (((piece.turn ?? 0) % 4) + 4) % 4;
    const map = (p) => {
        const u = p.x - frame.minX;
        const v = frame.maxY - p.y;
        switch (turn) {
            case 1:
                return { x: H - v, y: u };
            case 2:
                return { x: W - u, y: H - v };
            case 3:
                return { x: v, y: W - u };
            default:
                return { x: u, y: v };
        }
    };
    const width = turn % 2 ? H : W;
    const depth = turn % 2 ? W : H;
    const d = pathData(runs, map);
    // The piece's own dimensions, as the designer drew them: both extension
    // origins inside the piece's area. Each is [a, b, a', b', value]: the
    // extension origins and the dimension line's ends, in the symbol frame.
    const dimArea = rect([area.minX, area.minY, area.maxX, area.maxY], 60);
    const dims = dimensions
        .filter((dim) => contains(dimArea, dim.a) && contains(dimArea, dim.b))
        .filter((dim) => !(piece.dropDims ?? []).includes(Math.round(dim.measurement)))
        .map((dim) => {
            const u = dim.direction;
            const onLine = (p) => {
                const t = (p.x - dim.line.x) * u.x + (p.y - dim.line.y) * u.y;
                return { x: dim.line.x + u.x * t, y: dim.line.y + u.y * t };
            };
            const points = [dim.a, dim.b, onLine(dim.a), onLine(dim.b)].map(map);
            return [...points.flatMap((p) => [round(p.x), round(p.y)]), dim.value];
        })
        // A dimension whose ends coincide measures nothing on paper.
        .filter((dim) => dim[4] !== dim[6] || dim[5] !== dim[7]);
    // A side the designer left undimensioned gets its overall size, outside the
    // piece: the width in front of it, the depth on its left. A square or round
    // piece dimensioned once needs no second figure.
    const across = (dim) => Math.abs(dim[6] - dim[4]) >= Math.abs(dim[7] - dim[5]);
    const W0 = round(turn % 2 ? H : W);
    const D0 = round(turn % 2 ? W : H);
    const square = Math.abs(W0 - D0) <= 15;
    if (!piece.noAddedDims && !(square && dims.length)) {
        const OFF = 250;
        if (!dims.some(across)) dims.push([0, D0, W0, D0, 0, D0 + OFF, W0, D0 + OFF, piece.width]);
        if (!dims.some((dim) => !across(dim)))
            dims.push([0, 0, 0, D0, -OFF, 0, -OFF, D0, piece.depth]);
    }
    const mismatch = Math.max(Math.abs(width / piece.width - 1), Math.abs(depth / piece.depth - 1));
    return {
        definitionId: piece.definitionId,
        size: { width: piece.width, depth: piece.depth },
        frame: { width: round(width), depth: round(depth) },
        d,
        dims,
        mismatch,
        area,
        frameBox: frame,
        turn,
        runs,
        map,
    };
};

/** SVG path data, 1 mm grid, relative moves where they are shorter. */
function pathData(runs, map) {
    const f = (v) => String(round(v));
    return runs
        .map((run) => {
            const s = map(run.start);
            let d = `M${f(s.x)} ${f(s.y)}`;
            let last = { x: round(s.x), y: round(s.y) };
            for (const seg of run.segs) {
                const to = map(seg.to);
                const t = { x: round(to.x), y: round(to.y) };
                if (t.x === last.x && t.y === last.y) continue;
                if (seg.r) {
                    // Flipping y turns a counter-clockwise DWG arc into SVG's sweep 0.
                    d += `A${f(seg.r)} ${f(seg.r)} 0 ${seg.large ? 1 : 0} ${seg.ccw ? 0 : 1} ${t.x} ${t.y}`;
                } else if (t.y === last.y) d += `H${t.x}`;
                else if (t.x === last.x) d += `V${t.y}`;
                else d += `L${t.x} ${t.y}`;
                last = t;
            }
            return d + (run.closed ? "Z" : "");
        })
        .filter((d) => /[AHVL]/.test(d))
        .join("");
}

const symbols = PIECES.map(buildPiece);
for (const s of symbols)
    if (s.mismatch > 0.03)
        console.warn(
            `! ${s.definitionId} ${s.size.width}×${s.size.depth}: drawn ${s.frame.width}×${s.frame.depth}`,
        );

await writeFile(
    outputPath,
    // One symbol a line: compact, and a rebuild diffs piece by piece.
    `{\n"source": "Мебель набор.dwg, layer «10. меб Итог»; scripts/build-dwg-furniture-symbols.mjs",\n"symbols": [\n${symbols
        .map(({ definitionId, size, frame, d, dims }) =>
            JSON.stringify({ definitionId, size, frame, d, dims }),
        )
        .join(",\n")}\n]\n}\n`,
);
console.log(
    `${symbols.length} symbols, ${(JSON.stringify(symbols.map(({ d, dims }) => ({ d, dims }))).length / 1024).toFixed(0)} KB`,
);

/* Debug: loose line ends of chosen pieces, in DWG and symbol coordinates -- */

// node scripts/build-dwg-furniture-symbols.mjs --ends sofa-two:1800 bookcase
if (process.argv.includes("--ends")) {
    const wanted = process.argv
        .slice(process.argv.indexOf("--ends") + 1)
        .filter((a) => !a.startsWith("--"));
    const distToSeg = (p, a, b) => {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const l = dx * dx + dy * dy;
        const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
        return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
    };
    for (const s of symbols) {
        const key = s.definitionId + ":" + s.size.width;
        if (!wanted.some((w) => w === s.definitionId || w === key)) continue;
        const polys = s.runs.map((run) => runPoints(run));
        const loose = [];
        polys.forEach((pts, i) => {
            if (s.runs[i].closed || pts.length < 2) return;
            const last = pts.length - 1;
            if (Math.hypot(pts[0].x - pts[last].x, pts[0].y - pts[last].y) < 1.5) return;
            for (const e of [0, last]) {
                const end = pts[e];
                const touches = polys.some((other, j) =>
                    other.some((q, k) => {
                        if (k === 0) return false;
                        // its own run: skip the segments that start or end at this end
                        if (j === i && (k === e || k - 1 === e || (e === last && k === last)))
                            return false;
                        return distToSeg(end, other[k - 1], q) < 1.5;
                    }),
                );
                if (touches) continue;
                // Carry the end on, straight, to the first line it meets.
                const prev = pts[e === 0 ? 1 : last - 1];
                const len = Math.hypot(end.x - prev.x, end.y - prev.y) || 1;
                const dir = { x: (end.x - prev.x) / len, y: (end.y - prev.y) / len };
                let hit = null;
                polys.forEach((other) =>
                    other.forEach((q, k) => {
                        if (!k) return;
                        const a = other[k - 1];
                        const ex = q.x - a.x;
                        const ey = q.y - a.y;
                        const den = dir.x * ey - dir.y * ex;
                        if (Math.abs(den) < 1e-9) return;
                        const t = ((a.x - end.x) * ey - (a.y - end.y) * ex) / den;
                        const u = ((a.x - end.x) * dir.y - (a.y - end.y) * dir.x) / den;
                        if (t > 1.5 && t < 400 && u >= -0.001 && u <= 1.001 && (!hit || t < hit.t))
                            hit = { t, x: end.x + dir.x * t, y: end.y + dir.y * t };
                    }),
                );
                const m = s.map(end);
                const to = hit
                    ? " -> dwg(" +
                      hit.x.toFixed(1) +
                      ", " +
                      hit.y.toFixed(1) +
                      ") +" +
                      hit.t.toFixed(0) +
                      "mm"
                    : " -> nothing within 400";
                loose.push(
                    "  dwg(" +
                        end.x.toFixed(1) +
                        ", " +
                        end.y.toFixed(1) +
                        ")  sym(" +
                        m.x.toFixed(0) +
                        ", " +
                        m.y.toFixed(0) +
                        ")  run " +
                        i +
                        to,
                );
            }
        });
        console.log(
            key +
                " frame " +
                JSON.stringify(s.frameBox) +
                " turn " +
                s.turn +
                ": " +
                loose.length +
                " loose ends",
        );
        if (loose.length) console.log(loose.join("\n"));
    }
}

// node scripts/build-dwg-furniture-symbols.mjs --runs bookcase:800 x0 y0 x1 y1  (symbol mm)
if (process.argv.includes("--runs")) {
    const at = process.argv.indexOf("--runs");
    const [key, ...box] = process.argv.slice(at + 1, at + 6);
    const [x0, y0, x1, y1] = box.map(Number);
    const s = symbols.find((x) => x.definitionId + ":" + x.size.width === key);
    s.runs.forEach((run, i) => {
        const pts = runPoints(run);
        const m = pts.map(s.map);
        if (!m.some((q) => q.x >= x0 && q.x <= x1 && q.y >= y0 && q.y <= y1)) return;
        const fmt = (q) => q.x.toFixed(1) + "," + q.y.toFixed(1);
        console.log(
            "run " +
                i +
                (run.closed ? " closed" : "") +
                (run.segs.some((g) => g.r) ? " arc" : "") +
                "  sym " +
                m.map(fmt).join(" ") +
                "\n       dwg " +
                pts.map(fmt).join(" "),
        );
    });
}

/* Debug: a contact sheet of every symbol ------------------------------------ */

if (DEBUG) {
    const CELL = 260;
    const COLS = 8;
    const cells = symbols.map((s, i) => {
        const x = (i % COLS) * CELL;
        const y = Math.floor(i / COLS) * CELL;
        const k = (CELL - 70) / Math.max(s.frame.width, s.frame.depth, 1);
        const ox = x + (CELL - s.frame.width * k) / 2;
        const oy = y + 30;
        return `<g transform="translate(${ox} ${oy}) scale(${k})"><rect width="${s.frame.width}" height="${s.frame.depth}" fill="#fff5f5" stroke="#e33" stroke-width="${1 / k}" stroke-dasharray="${4 / k}"/><line x1="0" x2="${s.frame.width}" y1="0" y2="0" stroke="#06f" stroke-width="${4 / k}"/><path d="${s.d}" fill="none" stroke="#000" stroke-width="${1 / k}"/></g><text x="${x + 6}" y="${y + 16}" font-size="12" font-family="sans-serif">${s.definitionId} ${s.size.width}×${s.size.depth} (${s.frame.width}×${s.frame.depth})</text>`;
    });
    const rows = Math.ceil(symbols.length / COLS);
    await writeFile(
        path.join(sourceDir, "symbols.svg"),
        `<svg xmlns="http://www.w3.org/2000/svg" width="${COLS * CELL}" height="${rows * CELL}" viewBox="0 0 ${COLS * CELL} ${rows * CELL}"><rect width="100%" height="100%" fill="#fff"/>${cells.join("")}</svg>`,
    );
}

/* Debug: each piece beside its source, for checking one by one ------------- */

if (process.argv.includes("--compare")) {
    const { mkdir } = await import("node:fs/promises");
    const dir = path.join(sourceDir, "compare");
    await mkdir(dir, { recursive: true });
    // all.svg from render.cjs: the whole layer, dimensions included, y up inside scale(1,-1).
    const all = await readFile(path.join(sourceDir, "all.svg"), "utf8");
    const body = all.slice(all.indexOf("<g "), all.lastIndexOf("</svg>"));
    const index = [];
    for (const [i, sym] of symbols.entries()) {
        const a = sym.area;
        const pad = 350;
        const vb = `${a.minX - pad} ${-a.maxY - pad} ${a.maxX - a.minX + 2 * pad} ${a.maxY - a.minY + 2 * pad}`;
        const W = sym.frame.width;
        const H = sym.frame.depth;
        const dims = sym.dims
            .map(([ax, ay, bx, by, lax, lay, lbx, lby, v]) => {
                const mx = (lax + lbx) / 2;
                const my = (lay + lby) / 2;
                return `<path d="M${ax} ${ay}L${lax} ${lay}M${bx} ${by}L${lbx} ${lby}M${lax} ${lay}L${lbx} ${lby}" stroke="#c00" stroke-width="6"/><text x="${mx}" y="${my - 20}" font-size="90" fill="#c00" text-anchor="middle">${v}</text>`;
            })
            .join("");
        const pad2 = 350;
        const right = `<svg x="620" y="40" width="560" height="560" viewBox="${-pad2} ${-pad2} ${W + 2 * pad2} ${H + 2 * pad2}"><rect x="0" y="0" width="${W}" height="${H}" fill="#f4f8ff" stroke="#9bd" stroke-width="4" stroke-dasharray="20"/><path d="${sym.d}" fill="none" stroke="#000" stroke-width="10"/>${dims}</svg>`;
        const left = `<svg x="20" y="40" width="560" height="560" viewBox="${vb}">${body}</svg>`;
        const name = `${String(i).padStart(2, "0")}-${sym.definitionId}-${sym.size.width}x${sym.size.depth}`;
        await writeFile(
            path.join(dir, name + ".svg"),
            `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="620" viewBox="0 0 1200 620"><rect width="1200" height="620" fill="#fff"/><text x="20" y="26" font-size="18" font-family="sans-serif">${name}: DWG source (left, red text = labels/dims as drawn) | built symbol, wall side at top (right, red = extracted dims)</text>${left}${right}</svg>`,
        );
        index.push(name);
        if (process.argv.includes("--overlay")) {
            const fb = sym.frameBox;
            const p = 120;
            const vb2 = `${fb.minX - p} ${-fb.maxY - p} ${fb.maxX - fb.minX + 2 * p} ${fb.maxY - fb.minY + 2 * p}`;
            const k = 1100 / (fb.maxX - fb.minX + 2 * p);
            const h = Math.round((fb.maxY - fb.minY + 2 * p) * k);
            await writeFile(
                path.join(dir, name + "-overlay.svg"),
                `<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="${h}" viewBox="${vb2}"><rect x="${fb.minX - p}" y="${-fb.maxY - p}" width="100%" height="100%" fill="#fff"/>${body.replace('stroke="#000" stroke-width="12"', 'stroke="#f33" stroke-width="16"')}<g transform="${sym.turn === 1 ? `matrix(0 -1 1 0 ${fb.minX} ${fb.maxY - fb.minY - fb.maxY})` : `translate(${fb.minX} ${-fb.maxY})`}"><path d="${sym.d}" fill="none" stroke="#000" stroke-width="5"/></g></svg>`,
            );
        }
    }
    await writeFile(path.join(dir, "index.json"), JSON.stringify(index));
}
