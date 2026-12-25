import { DEFAULT_FPS, type MediaInfo } from "../ffmpeg.js";
import { floorEven, towards } from "../helpers.js";
import { fixedRig, type MarkLight } from "./mark-light.js";
import {
  MARK,
  MARK_POSITIONS,
  MARK_SIZE_RANGE,
  markPercent,
  markSizeSpec,
  markStays,
  type AmbientGlow,
  type MarkPosition,
  type MarkSize,
  type MarkStyle,
  type MarkTuning,
  type MarkView,
} from "./mark-config.js";

export type Bounds = { x: number; y: number; width: number; height: number };

const MARK_BY_VIEW: Partial<Record<MarkView, Partial<typeof MARK>>> = {
  clear: {
    blurRatio: 0,
    minBlurRatio: 0,
    saturation: 1,
    tint: 0,
    ambient: [],
    shadowOpacity: 0,
    rimOpacity: 0,
    glint: 0,
  },
  rim: {
    ambient: [],
    shadowOpacity: 0,
  },
};

const DEBUG_BACKDROP = "0x808000";
const RIM_VIEW_DIM = 0.48;

const HD_HEIGHT = 720;

const SOBEL = {
  x: [-1, 0, 1, -2, 0, 2, -1, 0, 1],
  y: [-1, -2, -1, 0, 0, 0, 1, 2, 1],
};

// Slope towards the light as one kernel (×100 for integer taps).
const lightKernel = (deg: number) => {
  const [lx, ly] = towards(deg);
  return SOBEL.x.map((k, i) => Math.round(-100 * (k * lx + SOBEL.y[i] * ly))).join("|");
};

// 16-bit heightfields: at 8 bits their steps become rings across the glass,
// and the lens's offsets can't pass ±127px.
const FULL = 65535;
const MID = 32768;

// Refraction runs at 2×: remap moves whole pixels only, so at 1× the bevel
// would step.
const SS = 2;

const MERGE_GBR = "mergeplanes=map0s=0:map0p=0:map1s=1:map1p=0:map2s=2:map2p=0:format=gbrp";

// `margin` is the glass padding around the logo; `gap` its distance from the
// frame's edges, which the padding never overrides.
export function watermarkLayout(
  video: { width: number; height: number },
  bounds: { width: number; height: number },
  size: MarkSize | number = "medium",
  position: MarkPosition = "bottom-right",
): {
  VW: number;
  VH: number;
  LW: number;
  LH: number;
  margin: number;
  gap: number;
  LX: number;
  LY: number;
} {
  // Everything even: crop on subsampled yuv420p rounds odd sizes/offsets and
  // the patches must line up exactly.
  const VW = floorEven(video.width);
  const VH = floorEven(video.height);
  const { scale, gap: gapScale } = markSizeSpec(size);
  const mediumUnit = Math.sqrt(VW * VH);
  const unit = mediumUnit * scale;

  const aspect = bounds.width / bounds.height;
  const elongation = Math.max(aspect, 1 / aspect);
  const area = (unit * MARK.sizeRatio) ** 2 * elongation ** MARK.elongationGain;
  const w = Math.sqrt(area * aspect);
  const h = Math.sqrt(area / aspect);

  const clamp = Math.min(1, (MARK.maxSpan * VW) / w, (MARK.maxSpan * VH) / h);
  const LW = floorEven(Math.round(w * clamp));
  const LH = floorEven(Math.round(h * clamp));
  // Bites near the cap or on absurdly long frames: the cell must fit the frame.
  const fit = (n: number) => Math.min(n, Math.floor((VW - LW) / 2), Math.floor((VH - LH) / 2));
  const gap = fit(Math.round(mediumUnit * MARK.paddingRatio * gapScale));
  // The padding gives way to the gap (cell stays inside) and takes its parity
  // (corner even); bumping up stays within the gap, as it was below it.
  let margin = Math.min(fit(Math.round(unit * MARK.paddingRatio)), gap);
  if ((gap - margin) % 2) margin += 1;
  const [fx, fy] = MARK_POSITIONS[position];
  // Centred, the corner can land odd: a 1px nudge keeps it even.
  const along = (span: number, f: number) => {
    const at = gap + (span - 2 * gap) * f;
    return at - ((at - margin) % 2);
  };
  const LX = along(VW - LW, fx);
  const LY = along(VH - LH, fy);
  return { VW, VH, LW, LH, margin, gap, LX, LY };
}

// Where the mark stands: its layout, and the stops it makes, a stay each: given
// a route its positions in turn, looping it. A clip of unknown length stays put.
export function markPath(
  video: { width: number; height: number; duration: number },
  bounds: { width: number; height: number },
  {
    size,
    position,
    route = [],
  }: { size?: MarkSize | number; position?: MarkPosition; route?: MarkPosition[] },
) {
  const layout = watermarkLayout(video, bounds, size, position);
  const rotating = route.length > 1 && video.duration > 0;
  const stops = rotating ? route.map((at) => watermarkLayout(video, bounds, size, at)) : [layout];
  const stays = markStays(video.duration);
  const period = video.duration / stays;
  // Frames past the probed length hold the last stay.
  const stop = `mod(min(floor(t/${period}),${stays - 1}),${stops.length})`;
  // What a layout gives at the mark's stop, for crop and overlay.
  const at = (value: (stand: typeof layout) => number) =>
    rotating
      ? `'st(0,${stop});${stops.map((stand, i) => `${value(stand)}*eq(ld(0),${i})`).join("+")}'`
      : value(layout);
  // The logo box's corner less `inset`.
  const corner = (inset = 0) => [at(({ LX }) => LX - inset), at(({ LY }) => LY - inset)];
  return { layout, rotating, stops, stays, period, at, corner };
}

// c' = (1-s)·luma + s·c. colorchannelmixer has no offset term, so tints are luts.
const LUMA: Record<string, number> = { r: 0.299, g: 0.587, b: 0.114 };
const saturation = (s: number) =>
  ["r", "g", "b"]
    .flatMap((o) =>
      ["r", "g", "b"].map((i) => `${o}${i}=${((1 - s) * LUMA[i] + (o === i ? s : 0)).toFixed(4)}`),
    )
    .join(":");
// colorchannelmixer caps coefficients at ±2 (a matrix hits that near s≈2.1),
// so larger saturations are split into equal chained passes.
const saturate = (s: number) => {
  const passes = Math.max(1, Math.ceil(Math.log(s) / Math.LN2));
  return Array<string>(passes)
    .fill(`colorchannelmixer=${saturation(s ** (1 / passes))}`)
    .join(",");
};

// Inputs [0] video, [1] logo; output [out]. Sizes are computed from the probe,
// not filter expressions, so the glass crops only the patch under the logo.
// `base` rgba keeps a GIF's transparency and odd sizes (yuv420p would lose
// both), and 4:4:4 a ProRes's (encode/video.ts), with its chroma and depth.
// `light` aims the glass's light at the picture's (mark-light.ts) rather than
// MARK.lightAngle; its write() must follow before ffmpeg runs the graph.
// `tuning` overrides MARK values from debug mode; a debug view still has its say.
export function watermarkGraph(
  video: MediaInfo,
  logo: MediaInfo,
  {
    style,
    bounds = { x: 0, y: 0, width: logo.width, height: logo.height },
    base = "yuv420p",
    pad = "[0:v]",
    size = "medium",
    position = "bottom-right",
    view = "render",
    route = [],
    light,
    tuning,
  }: {
    style: MarkStyle;
    bounds?: Bounds;
    base?: "yuv420p" | "rgba" | "yuv444p10le" | "yuva444p10le";
    pad?: string;
    size?: MarkSize | number;
    position?: MarkPosition;
    view?: MarkView;
    route?: MarkPosition[];
    light?: MarkLight | null;
    tuning?: MarkTuning;
  },
): string {
  const M = { ...MARK, ...tuning, ...MARK_BY_VIEW[view] };
  const { layout, rotating, stops, stays, period, corner } = markPath(video, bounds, {
    size,
    position,
    route,
  });
  const { VW, VH, LW, LH, margin, gap } = layout;
  // Short stays keep half their time whole.
  const fade = Math.min(M.fadeSeconds, period / 4);
  // Ends a w×h rgba chain: clear at each move, fading out before it and in
  // after, whole at both ends of the clip. A 2px white clock off the video
  // holds the fade as its alpha (geq on the mark itself costs frames) and
  // multiplies into the mark.
  const lap = `mod(T,${period})`;
  const fading = (w: number, h: number) =>
    rotating
      ? `,format=gbrap[whole];${pad}crop=2:2,format=gbrap,geq=r=255:g=255:b=255:a='255*if(between(T,${fade},${video.duration - fade}),clip(min(${lap},${period}-${lap})/${fade},0,1),1)',scale=${w}:${h}:flags=neighbor[clock];[clock][whole]blend=all_mode=multiply`
      : "";
  const shorter = Math.min(VW, VH) * markSizeSpec(size).scale;
  const trimmed = bounds.width < logo.width || bounds.height < logo.height;
  const trim = trimmed ? `,crop=${bounds.width}:${bounds.height}:${bounds.x}:${bounds.y}` : "";

  // Scaled premultiplied, else the (usually black) transparent pixels bleed
  // into the antialiased edge and rim a light logo in dark.
  const scaleLogo = `premultiply=inplace=1,scale=${LW}:${LH}:flags=lanczos,unpremultiply=inplace=1`;

  // Pin limited-range yuv420p first: full-range sources (JPEG frame grabs,
  // some phone footage) otherwise convert differently from the glass patch
  // and leave a faint box. RGBA overlays need format=auto (default is yuv420).
  const rgb = base === "rgba";
  const full = base.includes("444");
  const open = rgb || full ? `format=${base}` : `format=yuv420p,crop=${VW}:${VH}:0:0`;
  const onto = ([x, y]: (number | string)[]) =>
    rgb
      ? `overlay=x=${x}:y=${y}:format=auto,format=rgba`
      : `overlay=x=${x}:y=${y}${full ? ":format=yuv444p10" : ""},format=${base}`;
  if (style === "plain" && view === "render") {
    return [
      `${pad}${open}[base]`,
      `[1:v]format=rgba${trim},${scaleLogo}${fading(LW, LH)}[logo]`,
      `[base][logo]${onto(corner())}[out]`,
    ].join(";");
  }

  // The cell: logo box plus `margin` padding so shadow and blur can spill.
  const P = margin;
  const CW = LW + 2 * P;
  const CH = LH + 2 * P;
  const [CX, CY] = corner(P);
  // Only the logo's box shows: the rest of the cell is backdrop for the blurs
  // and the lens to reach into, so a layer is cut to the box once it has what
  // it needs from around it. `G` px stay on as a guard for what looks a
  // little past an edge (bicubic scaling, chroma subsampling), and keep the
  // box a multiple of 8 into the cell: swscale dithers by position.
  const G = P - 8 * Math.max(0, Math.floor(P / 8) - 1);
  const [BW, BH] = [LW + 2 * G, LH + 2 * G];
  const box = `crop=${BW}:${BH}:${P - G}:${P - G}`;

  // Same matrix both ways keeps the cell's colours; it must match the source's
  // tag too, or overlay converts the whole frame (a JPEG grab is always bt601).
  const matrix = video.matrix ?? (VH >= HD_HEIGHT ? "bt709" : "bt601");
  const toRgb = rgb ? "" : `scale=in_color_matrix=${matrix}:in_range=tv,`;
  const fromRgb = rgb
    ? ""
    : `,scale=out_color_matrix=${matrix}:out_range=tv,format=${full ? "yuva444p10le" : "yuva420p"}`;

  // Frost only. A faint inverted backdrop (difference with white) keeps the
  // mark legible on white and black alike, whatever colour the logo is.
  if (style === "blur" && view === "render") {
    return [
      `${pad}${open},split[base][src]`,
      `[src]crop=${CW}:${CH}:${CX}:${CY},${toRgb}format=rgba,format=gbrap,gblur=sigma=${(shorter * M.blurStyleRatio).toFixed(2)}:steps=2:planes=7,${box},${saturate(M.blurSaturation)},split[frost][under]`,
      `[1:v]format=rgba${trim},${scaleLogo},pad=${BW}:${BH}:${G}:${G}:color=black@0,split[lg1][lg2]`,
      `[lg1]format=rgba,alphaextract,format=gray,split[mask][dmask]`,
      `[under]lutrgb=r=negval:g=negval:b=negval[inverted]`,
      `[inverted][dmask]alphamerge,colorchannelmixer=aa=${M.blurDifference}[difference]`,
      `[frost][difference]overlay=format=auto[lifted]`,
      `[lifted][mask]alphamerge[fill]`,
      `[lg2]colorchannelmixer=aa=${M.blurLogoOpacity}[faint]`,
      `[fill][faint]overlay=format=auto${fading(BW, BH)}${fromRgb}[cell]`,
      `[base][cell]${onto(corner(G))}[out]`,
    ].join(";");
  }

  // Pressed into the frame, its shape softened first. The depth steps sharply
  // down into the logo (debossSharp of it) and rounds down a wall over a narrow
  // blur, the surface sloping gently down to meet them over a wide one. It is
  // lit off the depth's slope towards the light, falling off like a surface's
  // light, as t/√(1+t²) of slope × gain: steep walls saturate, gentle slopes
  // still show. The floor is shaded and occluded where it meets the walls, most
  // in grooves and corners. The backdrop bends in as if seen from the light,
  // moving towards it with the slope's depth, which stretches it over the lit
  // walls. At 2×, as the lens; the maps are once only.
  if (style === "deboss" && view === "render") {
    const bend = M.debossBend;
    const soft = shorter * M.debossShapeRatio;
    // The slope, its bend and all, kept within the gap.
    const slope = Math.min(shorter * M.debossSlopeRatio, gap / (3 + bend));
    const reach = Math.ceil((3 + bend) * Math.hypot(slope, soft));
    const R = Math.min(reach + ((reach + P) % 2), gap);
    const [DW, DH] = [LW + 2 * R, LH + 2 * R];
    const [DW2, DH2, LW2, LH2, R2] = [DW, DH, LW, LH, R].map((n) => n * SS);
    const sigma = (blur: number) => `gblur=sigma=${(blur * SS).toFixed(2)}:steps=2`;
    const wall = shorter * M.debossWallRatio;
    // The rounded wall's steepest slope reads ±MID.
    const lightScale =
      (MID * Math.hypot(wall, soft) * SS * Math.sqrt(2 * Math.PI)) / (8 * 100 * FULL);
    const [lx, ly] = towards(M.debossLightAngle);
    const sampleAt = (c: "X" | "Y", along: number, last: number) =>
      `geq=lum='round(clip(${c}-p(X,Y)*${((bend * slope * SS * along) / FULL).toPrecision(6)},0,${last}))'`;
    const toLayer = `format=gray,scale=${DW}:${DH}:flags=bicubic,format=gbrp`;
    const tone = `255-(255-val)*(255-val)*${(M.debossTint / 255).toPrecision(6)}`;
    return [
      `${pad}${open},split[base][src]`,
      `[src]crop=${DW}:${DH}:${corner(R).join(":")},${toRgb}format=gbrp,scale=${DW2}:${DH2}:flags=bicubic[src2]`,
      `[1:v]format=rgba${trim},scale=${LW2}:${LH2}:flags=lanczos,pad=${DW2}:${DH2}:${R2}:${R2}:color=black@0,format=rgba,alphaextract,format=gray,format=gray16le,${sigma(soft)},split=5[m1][m2][m3][m4][m5]`,
      `[m2]${sigma(wall)}[wall]`,
      `[m1][wall]blend=all_expr='${FULL}-A*${M.debossSharp}-B*${(1 - M.debossSharp).toFixed(3)}'[top]`,
      `[m3]${sigma(slope)},split=4[w1][w2][w3][w4]`,
      `[w1]lut=c0='${FULL}-val*${M.debossSlope}'[dip]`,
      `[top][dip]blend=all_mode=multiply,split[h1][h2]`,
      `[m5]${sigma(shorter * M.debossOcclusionRatio)}[around]`,
      `[m4][around]blend=all_expr='A*(1-B/${FULL})*${M.debossOcclusion}'[occlusion]`,
      // Floor shade and occlusion, screened.
      `[h2][occlusion]blend=all_expr='${FULL}-(${FULL}-(${FULL}-A)*${(1 - M.debossShade).toFixed(3)})*(1-B/${FULL})'[dim]`,
      `[h1]convolution=0m='${lightKernel(M.debossLightAngle)}':0rdiv=${lightScale.toPrecision(6)}:0bias=${MID},lut=c0='st(0,(val-${MID})*${(M.debossGain / MID).toPrecision(6)});${MID}+${MID}*ld(0)/sqrt(1+ld(0)*ld(0))',split[lit1][lit2]`,
      `[lit1]lut=c0='clip(val-${MID},0,${MID})*${((M.debossHighlight * FULL) / MID).toPrecision(6)}',${toLayer}[lift]`,
      // The shadow screened with the dimming.
      `[lit2][dim]blend=all_expr='${FULL}-(${FULL}-clip(${MID}-A,0,${MID})*${((M.debossShadow * FULL) / MID).toPrecision(6)})*(1-B/${FULL})',${toLayer}[sink]`,
      `[w2]${sampleAt("X", lx, DW2 - 1)}[mapx]`,
      `[w3]${sampleAt("Y", ly, DH2 - 1)}[mapy]`,
      `[src2][mapx][mapy]remap,scale=${DW}:${DH}:flags=bicubic,split[bent][tinted]`,
      // Built-in blends only: an expression per pixel would cost more than the rest.
      `[tinted]lutrgb=r='${tone}':g='${tone}':b='${tone}',split[c1][c2]`,
      `[c1][lift]blend=all_mode=multiply[light]`,
      `[c2][sink]blend=all_mode=multiply[dark]`,
      `[bent][light]blend=all_mode=addition[lifted]`,
      `[lifted][dark]blend=all_mode=subtract,format=gbrap[pressed]`,
      // Only what it reaches changes: no conversion round trip leaves a box.
      `[w4]lut=c0='clip(val*64,0,${FULL})',format=gray,scale=${DW}:${DH}:flags=bicubic[reached]`,
      `[pressed][reached]alphamerge${fading(DW, DH)}${fromRgb}[cell]`,
      `[base][cell]${onto(corner(R))}[out]`,
    ].join(";");
  }

  const sigma = (shorter * M.blurRatio).toFixed(2);
  const minSigma = (shorter * M.minBlurRatio).toFixed(2);
  const rimSigma = (shorter * M.rimBlurRatio).toFixed(2);
  const shadowSigma = (shorter * M.shadowBlurRatio).toFixed(2);
  const shadowDy = Math.max(1, Math.round(shorter * M.shadowOffsetRatio));

  const reach = Math.ceil(3 * shorter * M.shadowBlurRatio) + shadowDy;
  const S = reach + ((reach + P) % 2);
  const [SW, SH] = [LW + 2 * S, LH + 2 * S];
  // One erosion pass per px, sized off the frame so a hairline stays one. A
  // fractional part blends in one more pass: an antialiased sub-pixel line.
  const rimWidth = Math.max(1, Math.round(Math.min(VW, VH) / HD_HEIGHT)) * markSizeSpec(size).rim;
  const rimPx = Math.floor(rimWidth + 1e-6);
  const rimPart = rimWidth - rimPx;
  const erode = (passes: number) => Array<string>(passes).fill("erosion").join(",");
  const rimErode =
    rimPart < 0.01
      ? [`[m2]${erode(rimPx)}[eroded]`]
      : [
          `[m2]${rimPx ? `${erode(rimPx)},` : ""}split[er1][er2]`,
          `[er2]erosion[er3]`,
          `[er1][er3]blend=all_expr='A+(B-A)*${rimPart.toFixed(3)}'[eroded]`,
        ];

  const [CW2, CH2, LW2, LH2, P2, BW2, BH2] = [CW, CH, LW, LH, P, BW, BH].map((n) => n * SS);
  const box2 = `crop=${BW2}:${BH2}:${P2 - G * SS}:${P2 - G * SS}`;
  // Wide + narrow blur, averaged: half height on a straight edge. Edge slope
  // is FULL/(σ√2π); the narrow one is 3× steeper, so the mean's 2×. Left
  // unclipped: clipping each blur at the edge's half height creased it along
  // that contour, which a convex corner pulls inwards, one arc per blur.
  const bevel = Math.min(LW, LH) * M.bevelRatio * SS;
  const edgeSlope = (2 * FULL) / (bevel * Math.sqrt(2 * Math.PI));
  // Edge→0, interior→FULL, for the bevel mask.
  const stretch = `lut=c0='clip((val-${MID})*2,0,${FULL})'`;
  // Thin strokes flattened: a stroke under ~bevel/2 never takes the narrow
  // blur past half height, so it has no core. The cores, blurred wide and
  // boosted, reach a thick shape's edges and corners at 1 and fade to 0 over
  // a stroke too thin to hold a bevel. It scales the slopes, not the field:
  // a gain falling along a taper would add a slope of its own.
  const thick = `${stretch},gblur=sigma=${bevel.toFixed(2)}:steps=2,lut=c0='st(0,clip(val*${(M.coreGain / FULL).toPrecision(6)},0,1));${FULL}*ld(0)*ld(0)*(3-2*ld(0))'`;
  // Reads [mk1] and [mk2]; one gain per slope (and core glow), from [k1] on.
  const heightfield = (out: string, slopes: number) => [
    `[mk1]gblur=sigma=${bevel.toFixed(2)}:steps=2[hw]`,
    `[mk2]gblur=sigma=${(bevel / 3).toFixed(2)}:steps=2,split[hn][hc]`,
    `[hw][hn]blend=all_mode=average,${box2}${out}`,
    `[hc]${thick},${box2},split=${slopes}${Array.from({ length: slopes }, (_, i) => `[k${i + 1}]`).join("")}`,
  ];
  const lensMask = (n: number) =>
    `scale=${LW2}:${LH2}:flags=lanczos,pad=${CW2}:${CH2}:${P2}:${P2}:color=black@0,format=rgba,alphaextract,format=gray,format=gray16le,split=${n}${Array.from({ length: n }, (_, i) => `[mk${i + 1}]`).join("")}`;
  // Sobel sums 8× the slope, so this scale gives `shift` at the steepest edge.
  // convolution applies rdiv after summing, so the scale costs no precision.
  const refractPx = Math.min(LW, LH) * M.refractRatio * SS;
  const sobel = (axis: "x" | "y", shift: number) => {
    const scale = shift / (8 * edgeSlope);
    return `convolution=0m='${SOBEL[axis].join(" ")}':0rdiv=${scale.toPrecision(6)}:0bias=${MID}`;
  };
  // Field [<field>]'s slope on `axis`, `thin` of it as the core gain [k<n>]
  // fades; clipped, as a blend expression wraps.
  const lensSlope = (
    axis: "x" | "y",
    n: number,
    field: string,
    shift: number,
    thin = M.thinRefract,
  ) =>
    `[${field}]${sobel(axis, shift)}[s${axis}];[s${axis}][k${n}]blend=all_expr='clip(${MID}+(A-${MID})*(${thin}+B*${((1 - thin) / FULL).toPrecision(6)}),0,${FULL})'`;
  // Offsets in 1/SUB px so the chroma split scales them before rounding.
  const SUB = 8;
  // remap coordinates into the cell, mirrored back in at its edges.
  const sampleAt = (axis: "x" | "y", gain: number) => {
    const [c, last] = axis === "x" ? ["X", CW2 - 1] : ["Y", CH2 - 1];
    const at = `abs(${c}+${P2 - G * SS}+(p(X,Y)-${MID})*${(gain / SUB).toPrecision(6)})`;
    return `geq=lum='st(0,${at});round(clip(if(gt(ld(0),${last}),${2 * last}-ld(0),ld(0)),0,${last}))'`;
  };

  // Red = x, green = y, so no shift reads olive; full swing at the steepest
  // edge whatever refractRatio is.
  if (view === "displacement") {
    return [
      `${pad}${open},drawbox=w=iw:h=ih:color=${DEBUG_BACKDROP}:t=fill[base]`,
      `[1:v]format=rgba${trim},${lensMask(3)}`,
      ...heightfield(",split=3[hx][hy][hz]", 2),
      `${lensSlope("x", 1, "hx", MID - 1)},format=gray[mx]`,
      `${lensSlope("y", 2, "hy", MID - 1)},format=gray[my]`,
      `[hz]format=gray,lut=c0=0[mz]`,
      `[my][mz][mx]${MERGE_GBR},format=rgba[map]`,
      `[mk3]${box2}[shape]`,
      `[map][shape]alphamerge,scale=${BW}:${BH}:flags=bicubic${fromRgb}[cell]`,
      `[base][cell]${onto(corner(G))}[out]`,
    ].join(";");
  }

  // Chrome on the glass's depth, its slope × metalDepth the tangent of the
  // surface's tilt θ. It mirrors a sky around the light and the backdrop as
  // ground, the horizon between them where the mirrored view is side-on to the
  // light, so further down the sides that face it. The ground is the backdrop
  // out along the mirrored view, furthest at the horizon and back at the foot.
  // It is grey but for the ambience's share of the backdrop's colour in from
  // the edges: the logo blurred and inverted, full at the edge (the blur's
  // half) and none deep inside. Hard lit over that: dark at the horizon, the
  // sky brightening towards the light, the ground easing back to the backdrop
  // down the side, and a highlight where it mirrors the light. Occluded in
  // from its edges, the logo blurred, moved towards the light and inverted,
  // but not on a stroke too thin for a bevel (coreGain), which it would fill.
  // Under it the drop shadows, black over black, so each screens into the
  // alpha below as box-shadow layers do. The maps are once only.
  if (style === "metal" && view === "render") {
    const side = Math.min(LW, LH);
    const rough = M.metalRoughness;
    const half = Math.min(1, 2 * rough);
    const unit = MID - 1;
    // In proportion to the size's percentage, from small's to the largest.
    const [p0, p1] = [markPercent("small"), MARK_SIZE_RANGE[1]];
    const k =
      M.metalDepthSmall +
      ((M.metalDepth - M.metalDepthSmall) * (markPercent(size) - p0)) / (p1 - p0);
    const [lx, ly] = towards(M.metalLightAngle);
    const [hc, hs] = [Math.cos, Math.sin].map((f) => f((M.metalLightHeight * Math.PI) / 180));
    // Sampled outwards, against the slope.
    const reach = (-side * M.metalReflectRatio * SS * SUB) / unit;
    // The slope's tangent squared (tan²θ) from slopes A and B.
    const tan2 = `${k * k}*((A-${MID})*(A-${MID})+(B-${MID})*(B-${MID}))/${unit * unit}`;
    // The mirrored view's reach along A's axis: sin2θ of the slope's share.
    const across = `blend=all_expr='${MID}+(A-${MID})*${2 * k}/(1+${tan2})'`;
    // cos²θ, and the mirrored view towards the light (R·L), -1 to 1.
    const facet = [
      `st(0,1/(1+${tan2}))`,
      `st(1,ld(0)*${(-2 * k * hc).toFixed(4)}*((A-${MID})*${lx.toFixed(4)}+(B-${MID})*${ly.toFixed(4)})/${unit}+(2*ld(0)-1)*${hs.toFixed(4)})`,
    ].join(";");
    const [sky, ground] = [M.metalSky, M.metalGround];
    // The foot, where it is upright, mirrors R·L = -sin(height).
    const studio = `if(gte(ld(1),0),${sky + ground}*ld(1)-${ground},-${ground}*pow(1-clip(-ld(1)/${hs.toFixed(4)},0,1),2))`;
    const specular = `${(M.metalShine * (1 - half)).toFixed(3)}*pow(max(0,ld(1)),${(M.metalGloss ** (1 - half)).toFixed(2)})`;
    const shade = `${facet};${MID}+${unit}*clip(${specular}+${studio},-1,1)`;
    // The occlusion's blur, moved towards the light by its share across the
    // frame (cos of its height), kept within the cell.
    const occlusion = side * M.metalOcclusionRatio * SS;
    const room = P2 - G * SS;
    const [ox, oy] = [lx, ly].map(
      (l) => room - Math.max(-room, Math.min(room, Math.round(occlusion * hc * l))),
    );
    const tint = side * M.metalAmbienceRatio * SS;
    const floor = 255 * M.metalFloor;
    const lift = `if(lt(val,${2 * floor}),${floor}+val*val/${4 * floor},val)`;
    const casts = M.metalShadows;
    const fall = Math.ceil(
      side * Math.max(0, ...casts.map((c) => c.offsetRatio + 3 * c.blurRatio)),
    );
    const F = fall + ((fall + P) % 2);
    const [FW, FH] = [LW + 2 * F, LH + 2 * F];
    const shadow = casts.map(
      ({ offsetRatio, blurRatio, opacity }, i) =>
        `[c${i}]${scaleLogo},pad=${FW}:${FH}:${Math.round(F - side * offsetRatio * lx)}:${Math.round(F - side * offsetRatio * ly)}:color=black@0,format=gbrap,gblur=sigma=${(side * blurRatio).toFixed(2)}:steps=2,colorchannelmixer=rr=0:gg=0:bb=0:aa=${opacity}${i ? `[d${i}];[s${i - 1}][d${i}]blend=all_mode=screen` : ""}[s${i}]`,
    );
    return [
      `${pad}${open},split[base][src]`,
      `[src]crop=${CW}:${CH}:${CX}:${CY},${toRgb}format=gbrp,gblur=sigma=${(side * M.metalBlurRatio * rough).toFixed(2)}:steps=2,lut=c0='${lift}':c1='${lift}':c2='${lift}',split[near][far]`,
      `[near]scale=${CW2}:${CH2}:flags=bicubic[cell2]`,
      // So wide a blur loses nothing an eighth the size.
      `[far]${box},scale=${Math.ceil(BW / 8)}:${Math.ceil(BH / 8)}:flags=area,gblur=sigma=${((side * M.metalReflectRatio) / 8).toFixed(2)}:steps=2,scale=${BW2}:${BH2}:flags=bilinear[average]`,
      `[1:v]format=rgba${trim},split=${casts.length + 1}[lens]${casts.map((_, i) => `[c${i}]`).join("")}`,
      `[lens]${lensMask(5)}`,
      ...heightfield(",split[h1][h2]", 3),
      `${lensSlope("x", 1, "h1", unit, M.metalThin)},split=4[nx1][nx2][nx3][nx4]`,
      `${lensSlope("y", 2, "h2", unit, M.metalThin)},split=4[ny1][ny2][ny3][ny4]`,
      `[nx1][ny1]${across},${sampleAt("x", reach)}[mapx]`,
      `[ny2][nx2]${across},${sampleAt("y", reach)}[mapy]`,
      // How far up the mirrored view points: cos2θ.
      `[nx4][ny4]blend=all_expr='st(0,${tan2});${FULL * M.metalSolid}*clip((1-ld(0))/(1+ld(0)),0,1)',format=gray,format=gbrp[solid]`,
      `[cell2][mapx][mapy]remap[seen]`,
      `[seen][average][solid]maskedmerge,split[mirror][colour]`,
      `[mk5]gblur=sigma=${tint.toFixed(2)}:steps=2,${box2},lut=c0='min(2*(${FULL}-val),${FULL})*${M.metalAmbience}',format=gray,format=gbrp[tint]`,
      `[mirror]colorchannelmixer=${saturation(0)}[grey]`,
      `[grey][colour][tint]maskedmerge[tinted]`,
      `[mk4]gblur=sigma=${occlusion.toFixed(2)}:steps=2,crop=${BW2}:${BH2}:${ox}:${oy},lut=c0='${FULL}-val'[around]`,
      `[around][k3]blend=all_mode=multiply[occluded]`,
      `[nx3][ny3]blend=all_expr='${shade}'[lit]`,
      // noise takes no gray and seeds each plane apart: back to gray keeps one grain.
      `[lit][occluded]blend=all_expr='clip(A-B*${((M.metalOcclusion * MID) / FULL).toPrecision(6)},0,${FULL})',format=gray,noise=alls=${Math.round(M.metalGrain * half)}:allf=u,format=gray,format=gbrp[shade]`,
      // The second input decides: multiplied under half, screened over it.
      `[tinted][shade]blend=all_mode=hardlight,format=gbrap[metal]`,
      `[mk3]${box2}[shape]`,
      `[metal][shape]alphamerge,scale=${BW}:${BH}:flags=bicubic${fading(BW, BH)}${fromRgb}[cell]`,
      ...shadow,
      casts.length
        ? `[s${casts.length - 1}]format=gbrap${fading(FW, FH)}${fromRgb}[shadow];[base][shadow]${onto(corner(F))}[shaded]`
        : "[base]null[shaded]",
      `[shaded][cell]${onto(corner(G))}[out]`,
    ].join(";");
  }

  const chroma = { r: 1 - M.chroma, g: 1, b: 1 + M.chroma };
  // The logo's centre where it stands at `time`, for the light's direction.
  const centreAt = (time: number): [number, number] => {
    const at = rotating
      ? stops[Math.min(Math.floor(time / period), stays - 1) % stops.length]
      : layout;
    return [at.LX + LW / 2, at.LY + LH / 2];
  };
  const rig = light
    ? light.rig({
        fallback: M.lightAngle,
        centreAt,
        radius: Math.hypot(LW, LH) / 2,
        fps: video.fps ?? DEFAULT_FPS,
      })
    : fixedRig(M.lightAngle);
  // Scaled like the lens so the steepest edge reads the cosine to the light,
  // ±1 facing it or away.
  const lightScale = MID / (8 * 100 * edgeSlope);
  const lighting = `${rig.follow("convolution", { "0m": lightKernel })}=0m='${lightKernel(rig.angle)}':0rdiv=${lightScale.toPrecision(6)}:0bias=${MID}`;
  // Rim and glint are their own layers on either side of side-on, rimGap/2
  // clear of it, each smoothstepped in over rimFalloff, in degrees off side-on
  // (asin of the cosine): one lut, as the slope may change every frame. The
  // core gain [k3] (and [k4]) fades the angle out: a stroke too thin for a
  // bevel has no direction, so it's glint all round.
  const radians = (deg: number) => (Math.min(Math.max(deg, 0), 180) * Math.PI) / 180;
  const halfGap = radians(M.rimGap) / 2;
  const ease = radians(Math.max(M.rimFalloff, 1));
  const ramp = (side: string) =>
    `st(1,clip((${side}ld(0)-${halfGap.toFixed(5)})/${ease.toFixed(5)},0,1));ld(1)*ld(1)*(3-2*ld(1))`;
  const rimLevel = [
    `lut=c0='st(0,asin(clip((val-${MID})/${MID},-1,1)));`,
    `st(2,${M.rimOpacity}*(${ramp("")}));`,
    `st(3,${M.glint}*(${ramp("-")}));`,
    `${FULL}*(ld(2)+ld(3))'`,
  ].join("");
  // core·level + (1-core)·glint.
  const rimLight = [
    `${rig.perFrame("[h4]", BW2, BH2)}${lighting},${rimLevel}[rimLevel]`,
    `[rimLevel][k3]blend=all_mode=multiply[rimCore]`,
    `[k4]lut=c0='(${FULL}-val)*${M.glint}'[rimThin]`,
    `[rimCore][rimThin]blend=all_mode=addition,format=gray,scale=${BW}:${BH}:flags=bicubic[light]`,
  ];
  // Glass light, inner shadows in white: the logo blurred over each glow's
  // bevel, moved towards the light and inverted, inside the logo. They hug
  // every edge, strongest on the far side, faint on the near one, and never
  // reach a thick shape's middle. A slope across the same blur lit the middle
  // too, with a terminator through it. Screened together as stacked white
  // layers would; 16-bit so the faint wide glows keep their levels.
  const ambientGlow = ({ bevelRatio, opacity }: AmbientGlow, i: number) => {
    const bevel = Math.min(LW, LH) * bevelRatio;
    const shift = (deg: number) => towards(deg).map((n) => Math.round(n * bevel * M.ambientShift));
    // A moving light may shift it any way round.
    const room = rig.moving
      ? Math.ceil(bevel * M.ambientShift)
      : Math.max(...shift(rig.angle).map(Math.abs));
    const crop = rig.follow("crop", {
      x: (deg) => String(room - shift(deg)[0]),
      y: (deg) => String(room - shift(deg)[1]),
    });
    const [dx, dy] = shift(rig.angle);
    const [w, h] = [BW + 2 * room, BH + 2 * room];
    const glow = `[am${i}]gblur=sigma=${Math.max(0.5, bevel).toFixed(2)}:steps=2,pad=${CW + 2 * room}:${CH + 2 * room}:${room}:${room},crop=${w}:${h}:${P - G}:${P - G},lut=c0='(${FULL}-val)*${opacity}'`;
    return `${rig.perFrame(glow, w, h)}${crop}=${BW}:${BH}:${room - dx}:${room - dy}`;
  };
  const glows = M.ambient.length;
  // The lens's core gain [k5], back at 1×, one per `core` glow.
  const cores = M.ambient.filter((glow) => glow.core).length;
  const whiten = (t: number, gain = 1) =>
    ["r", "g", "b"]
      .map(
        (c) =>
          `${c}='min(val*${gain.toFixed(3)},255)*${(1 - t).toFixed(3)}+${(255 * t).toFixed(1)}'`,
      )
      .join(":");
  // Plus-lighter adds its glows onto the frost, clipping at white, before the
  // frost takes the logo's alpha: they go in unmasked, the alpha masks them.
  // The light is the frost's own colour at ambientTint 1, so next to none on
  // a black frost. `ignoreBlend` glows, and all of them on "normal", are laid
  // over the glass in white instead, which shows on any backdrop.
  const ids = M.ambient.map((_, i) => i);
  const added =
    M.ambientBlend === "plus-lighter" ? ids.filter((i) => !M.ambient[i].ignoreBlend) : [];
  const laid = ids.filter((i) => !added.includes(i));
  const plusLighter = added.length > 0;
  // A white layer over the glass: the laid glows, or a clear one for none.
  const layered = laid.length > 0 || !glows;
  // Glows [ag<i>] screened into [<out>], as stacked white layers would.
  const screened = (group: number[], out: string) =>
    group.length === 1
      ? [`[ag${group[0]}]null[${out}]`]
      : group
          .slice(1)
          .map(
            (id, n) =>
              `[${n ? `${out}${n}` : `ag${group[0]}`}][ag${id}]blend=all_mode=screen[${out}${n === group.length - 2 ? "" : n + 1}]`,
          );
  const ambient = glows
    ? [
        `[m5]format=gray16le,split=${laid.length ? `${glows + 1}[amask]` : glows}${ids.map((i) => `[am${i}]`).join("")}`,
        ...(cores
          ? [
              `[k5]scale=${BW}:${BH}:flags=bicubic,format=gray16le,split=${cores}${M.ambient.map((glow, i) => (glow.core ? `[ac${i}]` : "")).join("")}`,
            ]
          : []),
        ...M.ambient.map(
          (glow, i) =>
            `${ambientGlow(glow, i)}${glow.core ? `[ar${i}];[ar${i}][ac${i}]blend=all_mode=multiply` : ""}[ag${i}]`,
        ),
        ...(plusLighter
          ? [
              ...screened(added, "aadd"),
              `[aadd]format=gray,format=rgba[aglow]`,
              `[frosted]split[fbase][fcolour]`,
              `[fcolour]lutrgb=${whiten(1 - M.ambientTint)}[acolour]`,
              `[acolour][aglow]blend=all_mode=multiply[alight]`,
              `[fbase][alight]blend=all_mode=addition[fill]`,
            ]
          : []),
        ...(laid.length
          ? [
              ...screened(laid, "alaid"),
              // gray→rgba put the glow in r, moved to alpha under white.
              `[amask]${box}[ashape]`,
              `[ashape][alaid]blend=all_mode=multiply,format=gray,format=rgba,colorchannelmixer=aa=0:ar=1,lutrgb=r=255:g=255:b=255[ambient]`,
            ]
          : []),
      ]
    : [`[m5]${box},format=rgba,colorchannelmixer=aa=0[ambient]`];

  const tint = whiten(M.tint);
  // Lifted towards white so the rim still reads as light on dark/grey video.
  const rimPaint = [saturate(M.rimSaturation), `lutrgb=${whiten(M.rimWhite, M.rimGain)}`].join(",");

  const keep = (1 - RIM_VIEW_DIM).toFixed(3);
  // Towards black and neutral chroma, at the base's depth.
  const neutral = `(minval+maxval)/2+(val-(minval+maxval)/2)*${keep}`;
  const dim = rgb
    ? `lutrgb=r=val*${keep}:g=val*${keep}:b=val*${keep}`
    : `lutyuv=y='minval+(val-minval)*${keep}':u='${neutral}':v='${neutral}'`;

  return [
    // The rim paints off the frame as it is; only what shows around it dims.
    view === "rim"
      ? `${pad}${open},split[undimmed][src];[undimmed]${dim}[base]`
      : `${pad}${open},split[base][src]`,
    // Both conversions name their matrix: on auto the way back falls to
    // bt601 and shifts the hue.
    `[src]crop=${CW}:${CH}:${CX}:${CY},${toRgb}format=rgba,split=3[cellA][cellB][cellC]`,
    `[cellB]${box},colorchannelmixer=aa=0[canvas]`,
    // Explicit formats: after a split of an open-format scale output,
    // alphaextract/extractplanes can't negotiate one.
    `[1:v]format=rgba${trim},split=3[l1][l2][l3]`,
    `[l1]${scaleLogo},pad=${CW}:${CH}:${P}:${P}:color=black@0[lg1]`,
    `[lg1]format=rgba,alphaextract,format=gray,split[m5][shape]`,
    `[shape]${box},split=4[m1][m2][m3][m6]`,
    `[l2]${lensMask(2)}`,
    ...heightfield(",split=4[h1][h2][h3][h4]", cores ? 5 : 4),
    `${lensSlope("x", 1, "h1", refractPx * SUB)},split=3[hx1][hx2][hx3]`,
    `[hx1]${sampleAt("x", chroma.r)}[xr]`,
    `[hx2]${sampleAt("x", chroma.g)}[xg]`,
    `[hx3]${sampleAt("x", chroma.b)}[xb]`,
    `${lensSlope("y", 2, "h2", refractPx * SUB)},split=3[hy1][hy2][hy3]`,
    `[hy1]${sampleAt("y", chroma.r)}[yr]`,
    `[hy2]${sampleAt("y", chroma.g)}[yg]`,
    `[hy3]${sampleAt("y", chroma.b)}[yb]`,
    `[cellA]scale=${CW2}:${CH2}:flags=bicubic,format=gbrp,extractplanes=r+g+b[pr][pg][pb]`,
    `[pr]format=gray[cr]`,
    `[pg]format=gray[cg]`,
    `[pb]format=gray[cb]`,
    // remap repeats the maps' last frame, so they're computed once.
    `[cr][xr][yr]remap=format=gray[dr]`,
    `[cg][xg][yg]remap=format=gray[dg]`,
    `[cb][xb][yb]remap=format=gray[db]`,
    `[dg][db][dr]${MERGE_GBR},scale=${BW}:${BH}:flags=bicubic,format=rgba[refracted]`,
    // The heightfield's tail runs past the logo's edge, so only the logo's
    // shape refracts: the blurs below then pull in the backdrop as it is
    // around the glass, which gives the rim the colour it sits on.
    `[refracted][m6]alphamerge[inside]`,
    `[cellC][inside]overlay=x=${P - G}:y=${P - G}:format=auto,format=gbrap,split=3[rf1][rf2][rf3]`,
    // Frost on the flat, barely blurred on the bevel (inverted heightfield).
    `[rf1]gblur=sigma=${sigma}:steps=2:planes=7,${box}[frost]`,
    `[h3]${stretch},format=gray,scale=${BW}:${BH}:flags=bicubic,negate[bevelMask]`,
    `[rf2]gblur=sigma=${minSigma}:steps=1:planes=7,${box}[soft]`,
    `[soft][bevelMask]alphamerge[bevel]`,
    `[frost][bevel]overlay=format=auto,colorchannelmixer=${saturation(M.saturation)},lutrgb=${tint}${plusLighter ? "[frosted]" : "[fill]"}`,
    `[fill][m1]alphamerge${view === "rim" ? ",colorchannelmixer=aa=0" : ""}[glass]`,
    // Paint softened first so the rim's colour doesn't flicker with detail.
    ...rimLight,
    ...rimErode,
    `[m3][eroded]blend=all_mode=subtract[band]`,
    `[light][band]blend=all_mode=multiply[rimAlpha]`,
    `[rf3]gblur=sigma=${rimSigma}:steps=1:planes=7,${box},${rimPaint}[paint]`,
    `[paint][rimAlpha]alphamerge[rim]`,
    ...ambient,
    // Layers go on a transparent canvas so only covered pixels change: no
    // conversion round trip can leave a faint box.
    layered
      ? `[canvas][glass]overlay=format=auto[c2a];[c2a][ambient]overlay=format=auto[c2]`
      : `[canvas][glass]overlay=format=auto[c2]`,
    `[c2][rim]overlay=format=auto${fading(BW, BH)}${fromRgb}[cell]`,
    `[l3]${scaleLogo},pad=${SW}:${SH}:${S}:${S + shadowDy}:color=black@0,format=rgba,gblur=sigma=${shadowSigma}:steps=2,colorchannelmixer=rr=0:gg=0:bb=0:aa=${M.shadowOpacity}${fading(SW, SH)}${fromRgb}[shadow]`,
    `[base][shadow]${onto(corner(S))}[shaded]`,
    `[shaded][cell]${onto(corner(G))}[out]`,
    ...rig.driver(pad),
  ].join(";");
}

// bbox logs e.g. "... x1:50 x2:349 y1:160 y2:239 ..."; a fully transparent
// logo logs none, giving the whole image.
export function parseBounds(log: string, width: number, height: number): Bounds {
  const m = / x1:(\d+) x2:(\d+) y1:(\d+) y2:(\d+)/.exec(log);
  const [x1, x2, y1, y2] = (m ?? []).slice(1).map(Number);
  if (!m || x2 < x1 || y2 < y1 || x2 >= width || y2 >= height) {
    return { x: 0, y: 0, width, height };
  }
  return { x: x1, y: y1, width: x2 - x1 + 1, height: y2 - y1 + 1 };
}
