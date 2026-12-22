/** biome-ignore-all lint/performance/noBarrelFile: the engine's barrel */
// The React-free engine: everything in qrdx/core except the official frame
// library's data (core.ts adds it). The no-bundler browser build of
// qrdx/vanilla starts here, so a page doesn't download the whole library.

// The zod-free part of qrdx/types, and the schemas from a module of their
// own: tsup.config.ts builds that as dist/schemas.mjs, which the core and
// the React entry only re-export, so zod stays out of an app that never
// uses a schema (nothing here draws with one). Named, not `export *`: a
// bundled `export *` of another file becomes a runtime copy of its exports,
// which bundlers can't tree-shake (tests/core-bundles.test.ts checks the
// list against types/schemas.ts).
export * from "../types/plain";
export {
  angularGradientSchema,
  anyFrameSchema,
  baseTemplatePropsSchema,
  bodyPatternSchema,
  colorConfigSchema,
  colorTypeSchema,
  cornerEyeDotPatternSchema,
  cornerEyePatternSchema,
  customFrameSchema,
  errorLevelSchema,
  excavationSchema,
  eyeColorOverrideSchema,
  eyeColorsSchema,
  eyeGradientSpanSchema,
  eyeShapeOverrideSchema,
  eyeShapesSchema,
  frameSchema,
  frameSpecColorSchema,
  frameSpecLabelSchema,
  frameSpecPaintSchema,
  frameSpecSchema,
  frameSpecShapeSchema,
  frameStyleSchema,
  getFrameSpecIssues,
  gradientStopSchema,
  haloSchema,
  imageFitSchema,
  imagePaintSchema,
  imagePositionSchema,
  imageSettingsSchema,
  linearGradientSchema,
  logoOptionsSchema,
  logoShapeSchema,
  moduleFinishSchema,
  paletteModeSchema,
  palettePaintSchema,
  pickableCornerEyeDotPatternSchema,
  pickableCornerEyePatternSchema,
  qrArtImageSchema,
  qrArtModeSchema,
  qrArtSchema,
  qrArtVariantSchema,
  qrCodeShapeSchema,
  qrPropsSchema,
  qrShapeSchema,
  qrSilhouetteSchema,
  radialGradientSchema,
  shadowSchema,
  solidColorSchema,
  templateConfigSchema,
  templateDefinitionBaseSchema,
} from "../types/schemas";
export {
  createQRArtImage,
  DEFAULT_ART_INTENSITY,
  getQRArtColorIssue,
  getQRArtEyeColors,
  getQRArtVariant,
  getQRFunctionModules,
  isQRArtActive,
  loadQRArtImage,
  QR_ART_MIN_LUMA_GAP,
  QR_ART_SAMPLE_SIZES,
  type QRArtColorIssue,
  type QRArtEyeColorOptions,
  type QRArtPixels,
  type QRArtRenderOptions,
  renderQRArt,
} from "./art";
export * from "./bmp";
export { clampModuleScale, MODULE_SCALE_FLOOR } from "./body-patterns";
export {
  type CodewordMap,
  damagedCodewords,
  getCodewordMap,
} from "./codeword-map";
export * from "./compact";
/** Width and height of a code when `size` isn't given (128 px). */
export { DEFAULT_SIZE } from "./constants";
export * from "./detection";
export * from "./download";
export {
  downloadQRAs3DPrint,
  downloadQRAsIsometric,
  getQRAs3DPrint,
  getQRAsIsometricPNG,
  getQRAsIsometricSVG,
  type IsometricFormat,
  type Print3DFormat,
} from "./download-3d";
export {
  downloadPrintEPS,
  EPS_IMAGE_FILL_REASON,
  type EPSOptions,
  epsToDataUrl,
  getQRAsEPS,
  hasImageFill,
  type SVGToEPSOptions,
  svgToEPS,
} from "./eps";
export { getQRAsCanvas, getQRAsSVGDataUri } from "./export";
export {
  createFrameTree,
  FRAME_FONT_FAMILY,
  FRAME_FONT_STACKS,
  FRAME_GAP_RATIO,
  FRAME_LABEL_ATTRIBUTE,
  type FrameBox,
  type FrameLabel,
  type FrameLayout,
  type FramePath,
  type FramePolygon,
  type FrameRect,
  type FrameShape,
  type FrameTreeOptions,
  frameFontStack,
  frameLabels,
  getFrameDimensions,
  getFrameGapRatio,
  getFrameLayout,
  getFrameSecondaryText,
  getFrameText,
  isFrameActive,
} from "./frame";
export {
  FRAME_ICON_BOX,
  type FrameIconPath,
  getFrameIconPath,
} from "./frame-icons";
export {
  FRAME_IMPORT_LIMITS,
  type FrameImportColor,
  type FrameImportOptions,
  type FrameImportResult,
  type FrameImportWarning,
  importFrameSvg,
} from "./frame-import";
export {
  FrameSpecError,
  type FrameSpecOptions,
  getCustomFrameLayout,
  getFrameSpecColors,
  getFrameSpecGapRatio,
  resolveFrameSpec,
} from "./frame-spec";
export { mixFrameColors } from "./frame-text";
export {
  BUILT_IN_FRAME_SPECS,
  BUILT_IN_FRAMES,
  type BuiltInFrame,
  type BuiltInFrameStyle,
  frameSpecOf,
  GRADIENT_FRAME_DEFAULTS,
  getBuiltInFrame,
  getFrameColors,
} from "./frames/builtin";
export {
  OFFICIAL_FRAME_COUNT,
  OFFICIAL_FRAME_COUNTS,
} from "./frames/catalogue/counts";
export { OFFICIAL_FRAME_COLLECTIONS } from "./frames/collections";
export type {
  OfficialFrame,
  OfficialFrameCollection,
  OfficialFrameIndexEntry,
} from "./frames/official-types";
export { frameSpecHash } from "./frames/spec-hash";
export * from "./gif";
export {
  getLogoSizeLimit,
  getQRData,
  getQRSymbol,
  type QRSymbol,
} from "./helpers";
export * from "./ico";
export {
  ISOMETRIC_CORNER_EYES,
  ISOMETRIC_DEFAULTS,
  ISOMETRIC_EYE_FALLBACK,
  ISOMETRIC_HEIGHT_LIMITS,
  ISOMETRIC_VIEWS,
  type IsometricOptions,
  type IsometricRaise,
  type IsometricView,
  isometricRedrawsEyes,
  toIsometricSVGString,
} from "./isometric";
export {
  Fragment,
  h,
  isQRNode,
  type QRChild,
  type QRComponent,
  type QRNode,
  type QRNodeProps,
} from "./jsx/runtime";
export {
  LOGO_PLATE_INSET,
  LOGO_ROUNDED_RADIUS,
} from "./logo";
export {
  getLogoBlockDamage,
  LOGO_EC_SAFETY,
  type LogoBlockDamage,
  logoFitsBudget,
} from "./logo-budget";
export {
  LOGO_CLEANUP_MAX_SIDE,
  type LogoPixels,
  removeLogoBackdrop,
  removeLogoBackground,
} from "./logo-cleanup";
export {
  clampBgRadius,
  colorAlpha,
  eyeShapeOf,
  fitHaloColor,
  fitShadowInk,
  getBgRadiusLimit,
  getEyeStyleRisk,
  getHaloRisk,
  getShadowRisk,
  type HaloAdjustment,
  type HaloRefusal,
  type HaloRisk,
  haloTints,
  isSeeThroughBackground,
  resolveHalo,
  resolveShadow,
  type ShadowAdjustment,
  type ShadowRefusal,
  type ShadowRisk,
  weakestEyePattern,
} from "./looks";
export {
  BLOCK_DEPTH,
  FINISH_CONTRAST_MIN,
  type FinishPaints,
  type FinishRisk,
  finishPaints,
  getFinishRisk,
} from "./module-finish";
export {
  PALETTE_MODULE_SCALE_FLOOR,
  PALETTE_NONE,
  paletteColorsOf,
  paletteIndexMap,
  paletteMasks,
  paletteModeOf,
  paletteModuleScale,
  paletteShades,
} from "./palette";
export {
  partMarker,
  QR_EYE_ATTRIBUTE,
  QR_PART_ATTRIBUTE,
  QR_PARTS,
  type QRPart,
  type QRPartEye,
} from "./part-markers";
export { getQRAsSVGNode } from "./plain";
export * from "./print";
export {
  getPrint3DDefaultWidth,
  getPrint3DGrid,
  getQR3DModel,
  getQRAs3MF,
  getQRAsSTL,
  meshToSTL,
  PRINT_3D_DEFAULTS,
  PRINT_3D_FORMATS,
  PRINT_3D_LIMITS,
  PRINT_3D_MIN_MODULE_MM,
  PRINT_3D_MIN_QUIET_ZONE,
  type Print3DOptions,
  type Print3DRaise,
  type QR3DModel,
  type QRMesh,
} from "./print-3d";
export * from "./print-templates";
export {
  getQRCodeData,
  getQRCodeSVGProps,
  type QRCodeOptions,
  type QRCodeProps,
  resolveQRCodeProps,
} from "./qr-code-props";
export {
  circleQuietZone,
  getLayoutMargin,
  getQRShapePath,
  getQRSilhouetteFit,
  isShapedCode,
  type QRSilhouetteFit,
} from "./qr-shape";
export { renderToDOM } from "./render/dom";
export { type CreateElement, toHyperscript } from "./render/hyperscript";
export { renderToString } from "./render/string";
export {
  getStylePairRisk,
  isWeakSharpPair,
  SHARP_DOT_EYE_SAFE_BODIES,
  type StylePairRisk,
  WEAK_BODY_EYES,
  WEAK_DOT_EYES,
  WEAK_DOTS,
  WEAK_EYES,
  WEAK_SHARP_DOT_EYES,
} from "./scan-risk";
export * from "./scan-score";
export {
  createQRSilhouette,
  loadQRSilhouette,
} from "./silhouette";
export { toSVGElement, toSVGString } from "./svg";
export * from "./tiff";
export * from "./utils";
/** Reads an 8-bit PNG into RGBA pixels (no DOM or sharp), or null. */
export { type DecodedImage, decodePng as decodePNGPixels } from "./utils/png";
export * from "./webp";
