/**
 * Bannière (feature graphic) localisée — rendu satori et enregistrement. Le
 * stockage, la traduction et l'empreinte sont dans feature-graphic-store.ts, la
 * mise en page pure dans feature-graphic-layout.ts.
 *
 * Stockage (data/uploads):
 *   <projectId>/feature-graphic/art.<png|jpg>        illustration SANS texte
 *   <projectId>/feature-graphic/template.json        modèle (langue source)
 *   <projectId>/feature-graphic/locales/<locale>.jpg   bannière rendue par langue
 *   <projectId>/feature-graphic/locales/<locale>.json  textes rendus + empreinte
 * L'ancien `feature-graphic/current.*` (bannière unique) reste le repli de la
 * langue par défaut quand aucune bannière localisée n'existe.
 */
import { renderAsync } from "@resvg/resvg-js";
import satori from "satori";
import sharp from "sharp";
import {
  loadFonts,
  loadScriptFonts,
} from "@/lib/ai/generation/screenshot/fonts";
import { shapedWords } from "@/lib/ai/generation/screenshot/render";
import {
  createShaper,
  needsShaping,
} from "@/lib/ai/generation/screenshot/shaping";
import { measurerFor } from "@/lib/aso/font-metrics";
import { saveFile } from "@/lib/storage";
import {
  BADGE_BORDER,
  BADGE_GAP,
  BADGE_HEIGHT_SHARE,
  BADGE_LINE_HEIGHT,
  BADGE_MARGIN_TOP,
  badgePadX,
  badgePadY,
  badgeRowHeight,
  charAdvance,
  FEATURE_GRAPHIC_HEIGHT as H,
  FEATURE_GRAPHIC_WIDTH as W,
  fitBadges,
  fitHeadlineFontSize,
  HEADLINE_LINE_HEIGHT,
  isLightColor,
  isRtlLocale,
  localeFeatureGraphicPaths,
  rtlTokens,
  textColumnBox,
  type FeatureGraphicTemplate,
  type FeatureGraphicTexts,
  type ListingHeadlineTexts,
  type StoredFeatureGraphic,
} from "./feature-graphic-layout";
import {
  featureGraphicContextFor,
  featureGraphicFingerprint,
  loadFeatureGraphicContext,
  resolveLocaleFeatureGraphicTexts,
  type FeatureGraphicContext,
  type LocaleFeatureGraphic,
} from "./feature-graphic-store";

export * from "./feature-graphic-contrast";
export * from "./feature-graphic-layout";
export * from "./feature-graphic-store";

const JPEG_QUALITY = 90;
// Largeurs lues dans les polices, mais sans crénage ni mise en forme
// contextuelle (arabe): petite marge contre le débordement.
const WIDTH_SAFETY = 0.97;

/** Compose une bannière 1024×500 (JPEG, sans alpha). */
export async function renderFeatureGraphic(opts: {
  template: FeatureGraphicTemplate;
  texts: FeatureGraphicTexts;
  artDataUrl: string;
  locale: string;
}): Promise<Buffer> {
  const { template, texts, artDataUrl, locale } = opts;
  const allText = [texts.headline, ...texts.badges].join(" ");
  // Polices de script dans les graisses du rendu: Bold pour le titre, SemiBold
  // pour les badges (identiques au Regular pour les écritures dessinées par
  // satori, cf. WEIGHTED_SCRIPTS dans fonts.ts).
  const [fonts, script, badgeScript] = await Promise.all([
    loadFonts(),
    loadScriptFonts(allText, locale, "bold"),
    loadScriptFonts(allText, locale, "semibold"),
  ]);
  const missing = [...new Set([...script.missing, ...badgeScript.missing])];
  if (missing.length > 0) {
    throw new Error(
      `Script font unavailable (${missing.join(", ")}): the banner text would render as empty boxes.`,
    );
  }

  const rtl = isRtlLocale(locale);
  // satori ne compose pas les écritures indiennes: HarfBuzz s'en charge (cf.
  // shaping.ts). Même pile de polices que satori, par graisse utilisée.
  const shaped = !rtl && needsShaping(allText);
  const scriptStack = script.fonts.map((f) => f.data);
  const badgeScriptStack = badgeScript.fonts.map((f) => f.data);
  const [headlineShaper, badgeShaper] = shaped
    ? await Promise.all([
        createShaper([fonts.bold, ...scriptStack]),
        createShaper([fonts.semibold, ...badgeScriptStack]),
      ])
    : [null, null];
  const column = textColumnBox(template);
  const colWidth = column.width;
  const fitWidth = Math.floor(colWidth * WIDTH_SAFETY);
  // Même ordre de repli que satori: Poppins de la graisse utilisée, puis script.
  const measureHeadline = measurerFor(
    [fonts.bold, ...scriptStack],
    charAdvance,
  );
  const measureBadge = measurerFor(
    [fonts.semibold, ...badgeScriptStack],
    charAdvance,
  );
  const marginTop = texts.headline ? BADGE_MARGIN_TOP : 0;
  // Badges aussi grands que possible, dans une part de la hauteur de colonne:
  // le titre garde le reste.
  const { size: badgeSize, rows: badgeRowCount } = fitBadges({
    badges: texts.badges,
    maxWidth: fitWidth,
    maxHeight: Math.floor(column.height * BADGE_HEIGHT_SHARE) - marginTop,
    measure: measureBadge,
    measureToken: badgeShaper?.measure,
  });
  const badgeReserve =
    badgeRowCount > 0
      ? Math.ceil(badgeRowCount * badgeRowHeight(badgeSize) + marginTop)
      : 0;
  // Pastille pleine dans la couleur du texte, texte dans la couleur du fond:
  // lisible sur n'importe quelle illustration, même en vignette.
  const badgeInk = isLightColor(template.textColor)
    ? (template.backgroundGradientTo ?? template.backgroundColor)
    : "#ffffff";
  const headlineSize = texts.headline
    ? fitHeadlineFontSize({
        text: texts.headline,
        maxWidth: fitWidth,
        maxHeight: column.height - badgeReserve,
        measure: measureHeadline,
        measureToken: headlineShaper?.measure,
      })
    : 0;

  const light = isLightColor(template.textColor);
  const background = template.backgroundGradientTo
    ? `linear-gradient(135deg, ${template.backgroundColor}, ${template.backgroundGradientTo})`
    : template.backgroundColor;
  const align = rtl ? "flex-end" : "flex-start";

  const element = (
    <div
      style={{
        display: "flex",
        position: "relative",
        width: W,
        height: H,
        background,
        fontFamily: ["Poppins", ...script.fonts.map((f) => f.name)].join(", "),
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={artDataUrl}
        alt=""
        width={W}
        height={H}
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: W,
          height: H,
          objectFit: "cover",
        }}
      />
      <div
        style={{
          position: "absolute",
          top: 0,
          bottom: 0,
          // Colonne dans la zone de sécurité (recadrage horizontal du Play Store).
          left: column.left,
          width: colWidth,
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          alignItems: align,
        }}
      >
        {texts.headline ? (
          <div
            style={{
              display: "flex",
              color: template.textColor,
              fontSize: headlineSize,
              fontWeight: 700,
              lineHeight: HEADLINE_LINE_HEIGHT,
              letterSpacing: -0.5,
              textAlign: rtl ? "right" : "left",
              textShadow: light ? "0 2px 14px rgba(0,0,0,0.25)" : "none",
              ...(rtl
                ? {
                    flexDirection: "row-reverse" as const,
                    flexWrap: "wrap" as const,
                  }
                : {}),
              ...(headlineShaper
                ? {
                    flexWrap: "wrap" as const,
                    // Même espace que la simulation de fitHeadlineFontSize.
                    columnGap: measureHeadline(" ") * headlineSize,
                  }
                : {}),
            }}
          >
            {headlineShaper
              ? shapedWords(headlineShaper, texts.headline, {
                  fontSize: headlineSize,
                  lineHeight: HEADLINE_LINE_HEIGHT,
                  color: template.textColor,
                  shadow: light
                    ? { dy: 2, blur: 14, color: "rgba(0,0,0,0.25)" }
                    : undefined,
                })
              : rtl
                ? rtlTokens(texts.headline).map((token, i) => (
                    <span
                      key={i}
                      style={{
                        marginRight:
                          i > 0 ? Math.round(headlineSize * 0.24) : 0,
                      }}
                    >
                      {token}
                    </span>
                  ))
                : texts.headline}
          </div>
        ) : null}
        {texts.badges.length > 0 ? (
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              // RTL: premier badge à droite (row-reverse part du bord droit).
              flexDirection: rtl ? "row-reverse" : "row",
              justifyContent: "flex-start",
              marginTop,
            }}
          >
            {texts.badges.map((badge, i) => (
              <div
                key={i}
                style={{
                  display: "flex",
                  marginRight: rtl ? 0 : BADGE_GAP,
                  marginLeft: rtl ? BADGE_GAP : 0,
                  marginBottom: BADGE_GAP,
                  padding: `${badgePadY(badgeSize)}px ${badgePadX(badgeSize)}px`,
                  borderRadius: 999,
                  fontSize: badgeSize,
                  fontWeight: 600,
                  lineHeight: BADGE_LINE_HEIGHT,
                  color: badgeInk,
                  background: template.textColor,
                  border: `${BADGE_BORDER}px solid ${template.textColor}`,
                  boxShadow: "0 4px 14px rgba(0,0,0,0.22)",
                  ...(rtl ? { flexDirection: "row-reverse" as const } : {}),
                  ...(badgeShaper
                    ? { columnGap: badgeShaper.spaceAdvance * badgeSize }
                    : {}),
                }}
              >
                {badgeShaper
                  ? shapedWords(badgeShaper, badge, {
                      fontSize: badgeSize,
                      lineHeight: BADGE_LINE_HEIGHT,
                      color: badgeInk,
                    })
                  : rtl
                    ? rtlTokens(badge).map((token, j) => (
                        <span
                          key={j}
                          style={{
                            marginRight:
                              j > 0 ? Math.round(badgeSize * 0.28) : 0,
                          }}
                        >
                          {token}
                        </span>
                      ))
                    : badge}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );

  const svg = await satori(element, {
    width: W,
    height: H,
    fonts: [
      {
        name: "Poppins",
        data: fonts.regular,
        weight: 400 as const,
        style: "normal" as const,
      },
      {
        name: "Poppins",
        data: fonts.semibold,
        weight: 600 as const,
        style: "normal" as const,
      },
      {
        name: "Poppins",
        data: fonts.bold,
        weight: 700 as const,
        style: "normal" as const,
      },
      ...script.fonts.map((f) => ({
        name: f.name,
        data: f.data,
        weight: 400 as const,
        style: "normal" as const,
      })),
    ],
  });
  const rendered = await renderAsync(svg, {
    fitTo: { mode: "width", value: W },
    font: { loadSystemFonts: false },
  });
  if (rendered.width !== W || rendered.height !== H) {
    throw new Error(
      `Banner rendered at ${rendered.width}x${rendered.height}, expected ${W}x${H}.`,
    );
  }
  // Google Play refuse l'alpha sur le feature graphic: on aplatit sur le fond.
  return sharp(rendered.pixels, { raw: { width: W, height: H, channels: 4 } })
    .flatten({ background: template.backgroundColor })
    .jpeg({ quality: JPEG_QUALITY, chromaSubsampling: "4:4:4", mozjpeg: true })
    .toBuffer();
}

/** Rend et enregistre la bannière d'une langue avec des textes déjà résolus. */
export async function saveLocaleFeatureGraphic(
  projectCtx: FeatureGraphicContext,
  opts: {
    locale: string;
    texts: FeatureGraphicTexts;
    manual: boolean;
    listing?: ListingHeadlineTexts | null;
  },
): Promise<LocaleFeatureGraphic> {
  const ctx = featureGraphicContextFor(projectCtx, opts.locale);
  const jpeg = await renderFeatureGraphic({
    template: ctx.template,
    texts: opts.texts,
    artDataUrl: ctx.artDataUrl,
    locale: opts.locale,
  });
  const stored: StoredFeatureGraphic = {
    ...opts.texts,
    manual: opts.manual,
    fingerprint: featureGraphicFingerprint(ctx, opts.manual, opts.listing),
  };
  const paths = localeFeatureGraphicPaths(ctx.projectId, opts.locale);
  saveFile(paths.image, jpeg);
  saveFile(paths.texts, Buffer.from(JSON.stringify(stored, null, 2)));
  return {
    locale: opts.locale,
    url: `/api/files/${paths.image}?v=${Date.now()}`,
    texts: opts.texts,
    manual: opts.manual,
  };
}

/** Résout les textes puis rend et enregistre la bannière d'une langue. */
export async function generateLocaleFeatureGraphic(opts: {
  projectId: string;
  sourceLocale: string;
  locale: string;
  listing?: ListingHeadlineTexts | null;
  texts?: FeatureGraphicTexts;
  resetManual?: boolean;
}): Promise<LocaleFeatureGraphic> {
  const ctx = loadFeatureGraphicContext(opts.projectId);
  const { texts, manual } = await resolveLocaleFeatureGraphicTexts(ctx, opts);
  return saveLocaleFeatureGraphic(ctx, {
    locale: opts.locale,
    texts,
    manual,
    listing: opts.listing,
  });
}
