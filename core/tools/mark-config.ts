// No imports: the client reads these too.

export type AmbientGlow = {
  bevelRatio: number;
  opacity: number;
  core?: boolean;
  ignoreBlend?: boolean;
};

export const MARK = {
  // Square logo side fraction of the width and height geometric mean.
  sizeRatio: 0.064,
  // Long logo area exponent from equal area at 0 to equal short side at 1.
  elongationGain: 0.5,
  // Long logo side cap fraction of the matching frame side.
  maxSpan: 0.96,
  // Edge gap and glass padding fraction of the width and height geometric mean.
  paddingRatio: 0.05,

  // Frost blur fraction of the width and height minimum.
  blurRatio: 0.012,
  // Bevel blur floor fraction of the width and height minimum.
  minBlurRatio: 0.0008,
  // Frost saturation multiplier with no change at 1.
  saturation: 1.64,
  // Frost white mix.
  tint: 0.02,
  // Bevel width fraction of the logo width and height minimum.
  bevelRatio: 0.1,
  // Gain on a shape's blurred core; higher keeps thinner strokes refracting.
  coreGain: 5,
  // Steep bevel backdrop shift fraction of the logo width and height minimum.
  refractRatio: 1,
  // Refraction share kept where the core gain fades, on a stroke too thin
  // for a bevel.
  thinRefract: 0.46,
  // Red and blue edge shift split around green.
  chroma: 0.02,
  // Light direction in degrees clockwise from the top.
  lightAngle: -60,
  // Lit rim opacity.
  rimOpacity: 0.88,
  // Unlit rim (glint) opacity, the far side from the light.
  glint: 0.58,
  // Degrees around side-on to the light where neither rim nor glint shows.
  rimGap: 1,
  // Degrees the rim eases out over into the gap, and the glint in over out of it.
  rimFalloff: 28,
  // Rim backdrop saturation multiplier with no change at 1.
  rimSaturation: 2,
  // Rim brightness multiplier.
  rimGain: 7,
  // Rim white mix with a plain white rim at 1.
  rimWhite: 0.4,
  // Rim paint blur fraction of the width and height minimum: how far round
  // the edge the rim gathers its backdrop colour from.
  rimBlurRatio: 0.0018,
  // Glass light as stacked glows, each fading in from the edges over its bevel
  // (fraction of the logo width and height minimum) at its opacity: narrow and
  // strong at the edge, wide and faint further in. A `core` glow fades out
  // with the lens on strokes too thin for a bevel (coreGain), which it would
  // otherwise fill. An `ignoreBlend` glow skips ambientBlend and is laid over
  // the glass in white, so it still shows on a near-black backdrop.
  ambient: [
    { bevelRatio: 0.02, opacity: 0.09, core: true, ignoreBlend: true },
    { bevelRatio: 0.025, opacity: 0.24, core: true },
    { bevelRatio: 0.12, opacity: 0.06, core: true, ignoreBlend: true },
    { bevelRatio: 0.225, opacity: 0.12 },
  ] as AmbientGlow[],
  // Ambient shift towards the light in each glow's bevels: more leaves the
  // near edge darker against the far one.
  ambientShift: 1,
  // How the glows meet the glass: "normal" lays white over it, fading its
  // colour; "plus-lighter" adds light, keeping the backdrop's hue until a
  // channel clips.
  ambientBlend: "plus-lighter" as "normal" | "plus-lighter",
  // Plus-lighter light colour from white at 0 to the glass's own at 1: white
  // clips light backdrops' bright channels first and washes them out.
  ambientTint: 0.44,

  // Drop shadow blur fraction of the width and height minimum.
  shadowBlurRatio: 0.016,
  // Downward y-axis shadow offset fraction of the width and height minimum.
  shadowOffsetRatio: 0.016,
  // Drop shadow opacity.
  shadowOpacity: 0.08,

  // Blur style blur fraction of the width and height minimum.
  blurStyleRatio: 0.016,
  // Blur style backdrop saturation multiplier with no change at 1.
  blurSaturation: 1.8,
  // Blur style difference layer opacity, a white fill in the logo's shape.
  blurDifference: 0.12,
  // Blur style logo pixel opacity over the frost.
  blurLogoOpacity: 0.05,

  // Deboss light direction in degrees clockwise from the top, apart from the
  // glass's.
  debossLightAngle: 13,
  // Deboss shape blur fraction of the width and height minimum: how soft the
  // whole stamp is, its sharp step and the floor's occlusion included.
  debossShapeRatio: 0.0006,
  // Deboss wall share that steps sharply down at the logo's edge; the rest
  // rounds down over debossWallRatio.
  debossSharp: 0.4,
  // Deboss wall blur fraction of the width and height minimum: how rounded
  // its top and bottom edges are.
  debossWallRatio: 0.003,
  // Deboss downward slope blur fraction of the width and height minimum: how
  // far out the surface starts falling towards the logo.
  debossSlopeRatio: 0.016,
  // Deboss bend: how far the backdrop on the floor moves towards the light,
  // in slope blurs. Past ~2.5 it folds over the lit walls.
  debossBend: 1.33,
  // Deboss occlusion blur fraction of the width and height minimum: how far
  // across the floor it darkens from the walls.
  debossOcclusionRatio: 0.012,
  // Deboss occlusion opacity, in a groove too narrow for any floor.
  debossOcclusion: 0.18,
  // Deboss colour of the light its highlight adds and its shadow takes away:
  // white at 0 (plus-lighter, plus-darker); at 1 the backdrop screened with
  // itself, its own colour where it is dark and white where it is light, so a
  // dark backdrop keeps a dim light in its hue and a light one a deep shadow.
  debossTint: 0.68,
  // Deboss downward slope share of the full depth.
  debossSlope: 0.7,
  // Deboss light gain on the slope: more saturates more of the wall and lifts
  // the downward slope.
  debossGain: 1,
  // Deboss floor brightness multiplier.
  debossShade: 0.95,
  // Deboss shadow opacity where the wall faces straight away from the light.
  debossShadow: 0.66,
  // Deboss highlight opacity where the wall faces straight into the light.
  debossHighlight: 0.66,

  // Metal light direction in degrees clockwise from the top, apart from the
  // glass's.
  metalLightAngle: -13, // -45
  // Metal light height in degrees up from the frame: lower leaves the sky
  // further round the sides facing the light and the ground further up the
  // others.
  metalLightHeight: 45,
  // Metal roughness from chrome at 0 to sandblasted at 1: it blurs the
  // reflection, and up to half spreads and dims the highlight and adds grain.
  metalRoughness: 0.66, // 0.1
  // Metal depth at the largest size: the glass's slope, 1 at its steepest,
  // times this is the tangent of the surface's tilt, so more rounds the
  // strokes further in from their edges and stands the edges up.
  metalDepth: 2.75, // 3
  // Metal depth at small's size, the depth in proportion to the size's
  // percentage between the two: shallower reads clearer on a small mark.
  metalDepthSmall: 1.125,
  // Metal depth multiplier on a stroke too thin for a bevel (coreGain), whose
  // blurs barely rise.
  metalThin: 1,
  // Metal reflection reach fraction of the logo width and height minimum,
  // where it tilts 45° and mirrors the horizon: how far out it mirrors the
  // backdrop it faces.
  metalReflectRatio: 1.33, // 1
  // Metal reflection blur fraction of the logo width and height minimum, at
  // roughness 1.
  metalBlurRatio: 0.2,
  // Metal solidity where it faces up, easing to none where it tilts 45° and
  // mirrors the horizon: the backdrop it mirrors there averaged out (blurred
  // as far as it reaches) rather than seen through.
  metalSolid: 0.8,
  // Metal studio floor: the lightness it mirrors over black, easing to the
  // backdrop as is at twice it, so it shows on the darkest and leaves the
  // light untouched.
  metalFloor: 0.16,
  // Metal share of the backdrop's colour it takes on at its edges, from grey
  // at 0.
  metalAmbience: 0.96,
  // Metal ambience blur fraction of the logo width and height minimum: how far
  // in from the edges it takes on colour, grey beyond.
  metalAmbienceRatio: 0.1,
  // Metal sky opacity where it mirrors the light, the sky darkening from
  // there down to the horizon.
  metalSky: 0.9,
  // Metal darkening at the horizon, easing down the ground to none at the
  // edge's foot, where it mirrors the backdrop beside it.
  metalGround: 0.6,
  // Metal occlusion blur fraction of the logo width and height minimum: how
  // far in from the edges it darkens, moved that far towards the light so the
  // far side darkens most.
  metalOcclusionRatio: 0.016,
  // Metal occlusion opacity at the edge.
  metalOcclusion: 0.6,
  // Metal drop shadows, laid as layers cast away from the light: each the logo
  // offset and blurred (σ) by fractions of the logo width and height minimum.
  metalShadows: [
    { offsetRatio: 0.1325, blurRatio: 0.135, opacity: 0.28 },
    { offsetRatio: 0.0658, blurRatio: 0.04, opacity: 0.14 },
    { offsetRatio: 0.0324, blurRatio: 0.017, opacity: 0.1 },
    { offsetRatio: 0.0085, blurRatio: 0.006, opacity: 0.24 },
    { offsetRatio: 0.004, blurRatio: 0.003, opacity: 0.16 },
  ],
  // Metal highlight opacity at roughness 0, fading out by 0.5.
  metalShine: 1,
  // Metal highlight sharpness at roughness 0, easing to 1 by roughness 0.5.
  metalGloss: 100, // 300
  // Metal grain at roughness 0.5 and up, from none at 0 to 100.
  metalGrain: 30, // 30

  // Rotation seconds at each position, fades included, at least: the clip
  // divides into equal stays.
  rotateCadence: 2,
  // Rotation fade in and fade out seconds, each.
  fadeSeconds: 0.25,

  // Fortify's rings, the logo's outline repeated around it: line,
  // gap and the line's softness (sigma) in px on a 1080 frame, scaled up on a
  // larger one. A softness under 0.7 beats with the pixels, as moire. Strength
  // out of 255 at the logo and far from it, and how fast it falls, fraction of
  // the width and height minimum. Negative strengths draw dark lines, which
  // leave a darker hole once the logo is removed.
  ringLine: 0.75,
  ringGap: 3.25,
  ringSoft: 0.76,
  ringNear: -130,
  ringFar: -10.6,
  ringFallRatio: 0.08,
  // How much stronger every `ringEvery`th ring is, 0 for none: 1 is twice.
  ringAccent: 0,
  ringEvery: 4,
  // How far out the rings are strongest, fraction of the width and height
  // minimum: they ease up to there from nothing at the logo. 0 is at the logo.
  ringStart: 0.02,
  // Share of the frame the rings spread over at most, wherever the logo is:
  // full halfway out, then easing to nothing. The whole frame, unfaded, at 1.
  ringCover: 0.4,
  // How much of that lights and shades the picture in its own colour, and how
  // much is laid on whatever is there: all that shows on black or white.
  ringBlend: 0.17,
  ringFloor: 0.7,
  // How much of the rings' brightness goes into colour instead: none at 0, all
  // at 1, where they only turn the picture bluer and more orange.
  ringColour: 0,
};

// The clip in equal stays, as many as rotateCadence fits but two at least, so
// it opens and closes on a whole mark. Off the length as ffmpeg prints it,
// whole µs rounded half up to 1/100 s, so a browser's finer measure of the
// clip counts the same.
export const markStays = (duration: number) =>
  Math.max(
    2,
    Math.floor((Math.round(duration * 1e6) + 5e3) / (1e6 * MARK.rotateCadence)),
  );

export const MARK_SIZES = {
  small: { scale: 0.5, gap: 1.2, rim: 0.66 },
  medium: { scale: 1, gap: 1, rim: 1 },
  large: { scale: 2, gap: 1, rim: 1 },
};
export type MarkSize = keyof typeof MARK_SIZES;
export const isMarkSize = (value: unknown): value is MarkSize =>
  typeof value === "string" && Object.hasOwn(MARK_SIZES, value);

// A size as a number: a percentage, its scale in proportion, medium at
// MEDIUM_PERCENT.
export const MARK_SIZE_RANGE = [1, 100] as const;
const MEDIUM_PERCENT = 20;

export const markPercent = (size: MarkSize | number): number =>
  typeof size === "number" ? size : MARK_SIZES[size].scale * MEDIUM_PERCENT;

// A percentage takes its gap and rim from the sizes either side of its scale
// (the end ones' past them).
export function markSizeSpec(size: MarkSize | number) {
  const scale = markPercent(size) / MEDIUM_PERCENT;
  const stops = [MARK_SIZES.small, MARK_SIZES.medium, MARK_SIZES.large];
  const above = stops.findIndex((stop) => stop.scale >= scale);
  if (above < 1) return { ...stops.at(above)!, scale };
  const [a, b] = stops.slice(above - 1);
  const t = (scale - a.scale) / (b.scale - a.scale);
  return {
    scale,
    gap: a.gap * (1 - t) + b.gap * t,
    rim: a.rim * (1 - t) + b.rim * t,
  };
}

// Where along the frame's width and height the logo sits, 0 to 1.
export const MARK_POSITIONS = {
  "top-left": [0, 0],
  top: [0.5, 0],
  "top-right": [1, 0],
  left: [0, 0.5],
  center: [0.5, 0.5],
  right: [1, 0.5],
  "bottom-left": [0, 1],
  bottom: [0.5, 1],
  "bottom-right": [1, 1],
};
export type MarkPosition = keyof typeof MARK_POSITIONS;
export const isMarkPosition = (value: unknown): value is MarkPosition =>
  typeof value === "string" && Object.hasOwn(MARK_POSITIONS, value);

export const POSITIONS = Object.keys(MARK_POSITIONS) as MarkPosition[];

// Four bags of every position from `start`, each spent before the next, never
// the same twice running, looping back to `start` included.
export const shuffleRoute = (start: MarkPosition): MarkPosition[] => {
  const route = [start];
  let bag = POSITIONS.filter((at) => at !== start);
  while (route.length < 4 * POSITIONS.length) {
    if (bag.length === 0) bag = [...POSITIONS];
    const draws = bag.filter((at) => at !== route.at(-1));
    const next = draws[Math.floor(Math.random() * draws.length)];
    bag.splice(bag.indexOf(next), 1);
    route.push(next);
  }
  const end = route.length - 1;
  if (route[end] === start)
    [route[end - 1], route[end]] = [route[end], route[end - 1]];
  return route;
};

export const MARK_STYLES = [
  "plain",
  "glass",
  "blur",
  "deboss",
  "metal",
] as const;
export type MarkStyle = (typeof MARK_STYLES)[number];
export const isMarkStyle = (value: unknown): value is MarkStyle =>
  MARK_STYLES.includes(value as MarkStyle);

export const MARK_VIEWS = ["render", "displacement", "clear", "rim"] as const;
export type MarkView = (typeof MARK_VIEWS)[number];
export const isMarkView = (value: unknown): value is MarkView =>
  MARK_VIEWS.includes(value as MarkView);

// The MARK values debug mode turns, each kept to its [min, max].
export const MARK_TUNING = {
  coreGain: [1, 40],
  thinRefract: [0, 1],
  lightAngle: [-180, 180],
  debossLightAngle: [-180, 180],
  metalLightAngle: [-180, 180],
  metalRoughness: [0, 1],
  metalAmbience: [0, 1],
  metalSolid: [0, 1],
} satisfies Partial<Record<keyof typeof MARK, [number, number]>>;
export type MarkTuning = Partial<Record<keyof typeof MARK_TUNING, number>>;
