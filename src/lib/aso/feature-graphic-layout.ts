/**
 * Bannière (feature graphic) localisée — partie PURE (sans I/O): modèle,
 * validation et mise en page du texte. Testable sans storage ni satori.
 *
 * Principe: l'utilisateur fournit une ILLUSTRATION sans texte (1024×500, PNG
 * transparent ou plein) et un modèle (titre + 0 à 3 badges dans la langue
 * source). ASOFAST traduit le texte par langue et compose la bannière: même
 * visuel partout, texte dans la langue de la fiche. Une bannière en anglais sur
 * une fiche japonaise coûte des installations: le texte de la bannière est lu
 * avant la description.
 */

export const FEATURE_GRAPHIC_WIDTH = 1024;
export const FEATURE_GRAPHIC_HEIGHT = 500;
/**
 * Zone de sécurité horizontale. Le Play Store recadre la bannière dans plusieurs
 * emplacements (cartes de recherche/accueil ~16:9 au lieu de 2,05:1, coins
 * arrondis): jusqu'à ~70 px par côté disparaissent. Le texte reste donc à au
 * moins 96 px des bords gauche/droit, et l'illustration doit garder ses
 * éléments importants dans cette même zone.
 */
export const SAFE_MARGIN_X = 96;
/** Marge verticale de la colonne de texte (le Play Store recadre peu en hauteur). */
export const TEXT_PAD_Y = 44;
export const MAX_BADGES = 3;
export const MAX_HEADLINE_LENGTH = 60;
export const MAX_BADGE_LENGTH = 32;

const HEX = /^#[0-9a-fA-F]{6}$/;

/**
 * Dossier des bannières rendues. Surtout PAS `aso/<locale>/`: le nettoyage des
 * captures (removeStaleFrames, suppression des captures d'une langue) vide ce
 * dossier de tout ce qui n'est pas une frame `NN.jpg`.
 */
export function localeFeatureGraphicDir(projectId: string): string {
  return `${projectId}/feature-graphic/locales`;
}

/** Emplacements storage de la bannière rendue d'une langue (et de ses textes). */
export function localeFeatureGraphicPaths(projectId: string, locale: string) {
  const dir = localeFeatureGraphicDir(projectId);
  return {
    image: `${dir}/${locale}.jpg`,
    texts: `${dir}/${locale}.json`,
  };
}

/**
 * Origine du titre de la bannière: `custom` = `headline` du modèle, traduit;
 * `listingTitle` / `shortDescription` = champ de la FICHE de chaque langue (déjà
 * localisé et optimisé ASO, aucune traduction). Le titre de la fiche répète le
 * nom affiché sous la bannière par Google Play: `custom` par défaut.
 */
export type FeatureGraphicHeadlineSource =
  | "custom"
  | "listingTitle"
  | "shortDescription";

export type FeatureGraphicTemplate = {
  headlineSource: FeatureGraphicHeadlineSource;
  /** Titre dans la langue source (utilisé si headlineSource = "custom"). */
  headline: string;
  /** Badges courts (bénéfices), langue source, traduits par langue. */
  badges: string[];
  /** Côté du texte; l'illustration doit laisser cette zone libre. */
  textSide: "left" | "right";
  /** Part de la largeur réservée au texte (0.35 – 0.65). */
  textWidth: number;
  textColor: string;
  /** Fond sous l'illustration (visible là où elle est transparente). */
  backgroundColor: string;
  /** Dégradé optionnel du fond (null = fond uni). */
  backgroundGradientTo: string | null;
};

/** Textes effectivement rendus pour UNE langue (traduits ou édités). */
export type FeatureGraphicTexts = {
  headline: string;
  badges: string[];
};

/** Ce qui est enregistré à côté de la bannière rendue d'une langue. */
export type StoredFeatureGraphic = FeatureGraphicTexts & {
  /** Textes édités à la main: conservés tant qu'on ne revient pas à l'automatique. */
  manual: boolean;
  /** Empreinte des entrées du rendu (cf. featureGraphicFingerprintSource). */
  fingerprint: string;
};

export const DEFAULT_FEATURE_GRAPHIC_TEMPLATE: FeatureGraphicTemplate = {
  headlineSource: "custom",
  headline: "",
  badges: [],
  textSide: "left",
  textWidth: 0.52,
  textColor: "#ffffff",
  backgroundColor: "#4f46e5",
  backgroundGradientTo: "#7c3aed",
};

/**
 * Coupe à `max` caractères sans trancher un mot: au dernier espace si la coupe
 * garde au moins la moitié du texte, sinon net (CJK, mot unique très long).
 */
export function truncateAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max + 1);
  const space = cut.lastIndexOf(" ");
  return (space >= max / 2 ? cut.slice(0, space) : text.slice(0, max)).replace(
    /[\s,;:–-]+$/,
    "",
  );
}

function cleanText(value: unknown, max: number): string {
  return typeof value === "string"
    ? truncateAtWord(value.replace(/\s+/g, " ").trim(), max)
    : "";
}

/** Valide/normalise un modèle venant du client ou du disque. Jamais de throw. */
export function sanitizeFeatureGraphicTemplate(
  raw: unknown,
): FeatureGraphicTemplate {
  const r = (raw ?? {}) as Record<string, unknown>;
  const d = DEFAULT_FEATURE_GRAPHIC_TEMPLATE;
  const width =
    typeof r.textWidth === "number" && Number.isFinite(r.textWidth)
      ? r.textWidth
      : d.textWidth;
  return {
    headlineSource:
      r.headlineSource === "custom" ||
      r.headlineSource === "listingTitle" ||
      r.headlineSource === "shortDescription"
        ? r.headlineSource
        : // Modèles enregistrés avant headlineSource (booléen useListingTitle).
          r.useListingTitle === true
          ? "listingTitle"
          : d.headlineSource,
    headline: cleanText(r.headline, MAX_HEADLINE_LENGTH),
    badges: (Array.isArray(r.badges) ? r.badges : [])
      .map((b) => cleanText(b, MAX_BADGE_LENGTH))
      .filter(Boolean)
      .slice(0, MAX_BADGES),
    textSide: r.textSide === "right" ? "right" : "left",
    textWidth: Math.min(0.65, Math.max(0.35, width)),
    textColor:
      typeof r.textColor === "string" && HEX.test(r.textColor)
        ? r.textColor
        : d.textColor,
    backgroundColor:
      typeof r.backgroundColor === "string" && HEX.test(r.backgroundColor)
        ? r.backgroundColor
        : d.backgroundColor,
    backgroundGradientTo:
      r.backgroundGradientTo === null || r.backgroundGradientTo === ""
        ? null
        : typeof r.backgroundGradientTo === "string" &&
            HEX.test(r.backgroundGradientTo)
          ? r.backgroundGradientTo
          : d.backgroundGradientTo,
  };
}

/** Textes valides pour une langue (édition manuelle d'une langue). */
export function sanitizeFeatureGraphicTexts(raw: unknown): FeatureGraphicTexts {
  const r = (raw ?? {}) as Record<string, unknown>;
  return {
    headline: cleanText(r.headline, MAX_HEADLINE_LENGTH),
    badges: (Array.isArray(r.badges) ? r.badges : [])
      .map((b) => cleanText(b, MAX_BADGE_LENGTH))
      .filter(Boolean)
      .slice(0, MAX_BADGES),
  };
}

/** Relit le fichier .json d'une langue (anciens fichiers: textes seuls). */
export function sanitizeStoredFeatureGraphic(
  raw: unknown,
): StoredFeatureGraphic {
  const r = (raw ?? {}) as Record<string, unknown>;
  return {
    ...sanitizeFeatureGraphicTexts(r),
    manual: r.manual === true,
    fingerprint: typeof r.fingerprint === "string" ? r.fingerprint : "",
  };
}

/**
 * Chaîne à hacher pour savoir si une bannière est périmée: mise en page,
 * illustration et, pour des textes automatiques, ce dont ils dérivent (textes
 * du modèle, titre de la fiche). Des textes manuels ne périment pas quand le
 * texte du modèle change: seule la mise en page compte pour eux.
 */
export function featureGraphicFingerprintSource(opts: {
  template: FeatureGraphicTemplate;
  artHash: string;
  manual: boolean;
  listing?: ListingHeadlineTexts | null;
}): string {
  const { template: t, artHash, manual } = opts;
  const layout = [
    t.textSide,
    t.textWidth,
    t.textColor,
    t.backgroundColor,
    t.backgroundGradientTo,
  ];
  const text = manual
    ? null
    : {
        headlineSource: t.headlineSource,
        headline:
          t.headlineSource === "custom"
            ? t.headline
            : listingHeadline(t, opts.listing),
        badges: t.badges,
      };
  return JSON.stringify({ v: 1, layout, artHash, text });
}

/** Le modèle a-t-il quelque chose à écrire ? */
export function templateHasText(tpl: FeatureGraphicTemplate): boolean {
  return (
    tpl.headlineSource !== "custom" ||
    tpl.headline.length > 0 ||
    tpl.badges.length > 0
  );
}

/** Champs de la fiche d'une langue utilisables comme titre de bannière. */
export type ListingHeadlineTexts = {
  title?: string | null;
  shortDescription?: string | null;
};

/** Titre pris dans la fiche selon le modèle ("" si headlineSource = "custom"). */
export function listingHeadline(
  tpl: FeatureGraphicTemplate,
  listing?: ListingHeadlineTexts | null,
): string {
  if (tpl.headlineSource === "listingTitle")
    return (listing?.title ?? "").trim();
  if (tpl.headlineSource === "shortDescription")
    return (listing?.shortDescription ?? "").trim();
  return "";
}

const RTL_LANGS = new Set(["ar", "he", "iw", "fa", "ur"]);

export function isRtlLocale(locale: string): boolean {
  return RTL_LANGS.has(locale.toLowerCase().split(/[-_]/)[0]);
}

const RTL_CHAR = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const HEBREW = /[\u0590-\u05FF\uFB1D-\uFB4F]/;
const ARABIC = /[\u0600-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

/**
 * Satori n'applique pas l'algorithme bidi: une phrase arabe/hébraïque est posée
 * mot à mot de gauche à droite, donc illisible. On découpe en jetons (mots RTL,
 * et suites de mots LTR gardées ensemble, ex. "MP3" ou "Noise Remover") que
 * l'appelant pose dans un conteneur `row-reverse` + `wrap`: premier jeton à
 * droite, retour à la ligne qui repart de la droite.
 */
export function rtlTokens(text: string): string[] {
  const out: string[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const prev = out[out.length - 1];
    if (prev !== undefined && !RTL_CHAR.test(word) && !RTL_CHAR.test(prev)) {
      out[out.length - 1] = `${prev} ${word}`;
    } else {
      out.push(word);
    }
  }
  // L'hébreu n'a pas de mise en forme contextuelle: satori pose ses lettres de
  // gauche à droite, on les inverse donc dans chaque mot (l'arabe, lui, sort
  // déjà dans le bon sens à l'intérieur d'un mot).
  return out.map((t) =>
    HEBREW.test(t) && !ARABIC.test(t) ? Array.from(t).reverse().join("") : t,
  );
}

// Idéogrammes, kana, hangul: un glyphe ≈ 1 em et coupable n'importe où.
const CJK = /[぀-ヿ㐀-䶿一-鿿가-힯豈-﫿＀-￯]/;
// Écritures nettement plus larges que Poppins (même liste que render.tsx).
const WIDE = /[԰-֏஀-௿ఀ-౿ಀ-೿ഀ-ൿ඀-෿Ⴀ-ჿ]/;
// Marques combinantes: pas de largeur propre (évite de surestimer l'indien/thaï).
const COMBINING =
  /[̀-ͯऀ-ःऺ-ॏ॑-ॗॢॣঁ-ঃ়-ৗਁ-ਃ਼-ੑઁ-ઃ઼-્ଁ-ଃ଼-ୗஂா-்ఀ-ఄా-ౖಁ-ಃ಼-ೖഀ-ഃ഻-ൗඁ-ඃ්-ෟัิ-ฺ็-๎ັິ-ຼ່-ໍါ-ှ឴-៓ً-ְٰٟ-ׇ]/;

/** Largeur d'un caractère en em (réelle: cf. font-metrics, sinon charAdvance). */
export type MeasureChar = (ch: string) => number;
/** Largeur d'un mot entier en em, mise en forme comprise (cf. shaping.ts). Quand
 *  elle est fournie, elle remplace la somme des caractères: en écriture indienne
 *  un conjoint ou une voyelle réordonnée ne vaut pas la somme de ses lettres. */
export type MeasureToken = (token: string) => number;

/** Largeur estimée d'un caractère, en em, pour Poppins bold + polices de script. */
export function charAdvance(ch: string): number {
  if (COMBINING.test(ch)) return 0;
  if (CJK.test(ch)) return 1.0;
  if (WIDE.test(ch)) return 0.95;
  if (ch === " ") return 0.28;
  if (/[A-ZÀ-ÞА-ЯΑ-Ω]/.test(ch)) return 0.7;
  return 0.6;
}

/** Découpe en unités insécables: mots séparés par des espaces, et chaque
 *  caractère CJK isolé (le moteur peut couper entre deux idéogrammes). */
export function breakTokens(text: string): string[] {
  const tokens: string[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    let buf = "";
    for (const ch of word) {
      if (CJK.test(ch)) {
        if (buf) tokens.push(buf);
        tokens.push(ch);
        buf = "";
      } else {
        buf += ch;
      }
    }
    if (buf) tokens.push(buf);
  }
  return tokens;
}

function tokenWidth(
  token: string,
  measure: MeasureChar,
  measureToken?: MeasureToken,
): number {
  if (measureToken) return measureToken(token);
  let w = 0;
  for (const ch of token) w += measure(ch);
  return w;
}

/** Nombre de lignes à une taille donnée (null si un token seul déborde). */
export function lineCount(
  text: string,
  fontSize: number,
  maxWidth: number,
  measure: MeasureChar = charAdvance,
  measureToken?: MeasureToken,
): number | null {
  const tokens = breakTokens(text);
  if (tokens.length === 0) return 0;
  const space = measure(" ") * fontSize;
  let lines = 1;
  let current = 0;
  for (const token of tokens) {
    const w = tokenWidth(token, measure, measureToken) * fontSize;
    if (w > maxWidth) return null;
    const isCjk = CJK.test(token);
    const gap = current === 0 || isCjk ? 0 : space;
    if (current + gap + w <= maxWidth) {
      current += gap + w;
    } else {
      lines++;
      current = w;
    }
  }
  return lines;
}

export const HEADLINE_LINE_HEIGHT = 1.08;

/**
 * Plus grande taille (px) telle que le titre tienne dans la boîte, sans couper
 * un mot ni dépasser `maxLines`. Plancher `min` (le moteur coupera au besoin).
 */
export function fitHeadlineFontSize(opts: {
  text: string;
  maxWidth: number;
  maxHeight: number;
  maxLines?: number;
  max?: number;
  min?: number;
  measure?: MeasureChar;
  measureToken?: MeasureToken;
}): number {
  const {
    text,
    maxWidth,
    maxHeight,
    maxLines = 3,
    max = 66,
    min = 26,
    measure,
    measureToken,
  } = opts;
  for (let size = max; size > min; size--) {
    const lines = lineCount(text, size, maxWidth, measure, measureToken);
    if (lines === null) continue;
    if (lines <= maxLines && lines * size * HEADLINE_LINE_HEIGHT <= maxHeight)
      return size;
  }
  return min;
}

/** Marge après CHAQUE badge (dernier compris), en px: cf. le rendu. */
export const BADGE_GAP = 12;
/** Bordure d'un badge, en px (par côté). */
export const BADGE_BORDER = 2;
/** Interligne des badges: fixé (pas "normal") pour que la réserve soit exacte. */
export const BADGE_LINE_HEIGHT = 1.5;
/** Espace entre le titre et les badges, en px. */
export const BADGE_MARGIN_TOP = 28;
/** Part maximale de la hauteur de colonne que les badges peuvent occuper. */
export const BADGE_HEIGHT_SHARE = 0.55;
export const BADGE_MAX_FONT_SIZE = 32;
export const BADGE_MIN_FONT_SIZE = 16;
export const BADGE_MAX_ROWS = 3;

/** Padding horizontal d'un badge (par côté), proportionnel à sa police. */
export function badgePadX(fontSize: number): number {
  return Math.round(fontSize * 0.6);
}

/** Padding vertical d'un badge (par côté), proportionnel à sa police. */
export function badgePadY(fontSize: number): number {
  return Math.round(fontSize * 0.38);
}

/** Hauteur d'une rangée de badges, marge basse comprise, en px. */
export function badgeRowHeight(fontSize: number): number {
  return (
    fontSize * BADGE_LINE_HEIGHT +
    2 * badgePadY(fontSize) +
    2 * BADGE_BORDER +
    BADGE_GAP
  );
}

function badgeRows(
  badges: string[],
  size: number,
  maxWidth: number,
  measure: MeasureChar,
  measureToken?: MeasureToken,
): number | null {
  let rows = 1;
  let current = 0;
  for (const badge of badges) {
    // Le moteur compte la marge de chaque badge dans la largeur de la rangée.
    const w =
      tokenWidth(badge, measure, measureToken) * size +
      2 * badgePadX(size) +
      2 * BADGE_BORDER +
      BADGE_GAP;
    if (w > maxWidth) return null;
    if (current + w <= maxWidth) current += w;
    else {
      rows++;
      current = w;
    }
  }
  return rows;
}

/**
 * Plus grande taille de badge qui tient en largeur, sur au plus `maxRows`
 * rangées, et dont la hauteur totale reste sous `maxHeight`.
 */
export function fitBadges(opts: {
  badges: string[];
  maxWidth: number;
  maxHeight?: number;
  maxRows?: number;
  measure?: MeasureChar;
  measureToken?: MeasureToken;
}): { size: number; rows: number } {
  const {
    badges,
    maxWidth,
    maxHeight = Infinity,
    maxRows = BADGE_MAX_ROWS,
    measure = charAdvance,
    measureToken,
  } = opts;
  if (badges.length === 0) return { size: 0, rows: 0 };
  for (let size = BADGE_MAX_FONT_SIZE; size >= BADGE_MIN_FONT_SIZE; size--) {
    const rows = badgeRows(badges, size, maxWidth, measure, measureToken);
    if (rows === null || rows > maxRows) continue;
    if (rows * badgeRowHeight(size) <= maxHeight) return { size, rows };
  }
  const size = BADGE_MIN_FONT_SIZE;
  const rows =
    badgeRows(badges, size, maxWidth, measure, measureToken) ?? badges.length;
  return { size, rows: Math.min(rows, badges.length) };
}

/** Taille commune des badges pour qu'ils tiennent sur au plus deux rangées. */
export function fitBadgeFontSize(
  badges: string[],
  maxWidth: number,
  measure: MeasureChar = charAdvance,
  measureToken?: MeasureToken,
): number {
  return fitBadges({ badges, maxWidth, maxRows: 2, measure, measureToken })
    .size;
}

/** Colonne de texte (px), côté et largeur du modèle, dans la zone de sécurité. */
export function textColumnBox(tpl: FeatureGraphicTemplate): {
  left: number;
  top: number;
  width: number;
  height: number;
} {
  const width =
    Math.round(FEATURE_GRAPHIC_WIDTH * tpl.textWidth) - SAFE_MARGIN_X;
  return {
    left:
      tpl.textSide === "left"
        ? SAFE_MARGIN_X
        : FEATURE_GRAPHIC_WIDTH - SAFE_MARGIN_X - width,
    top: TEXT_PAD_Y,
    width,
    height: FEATURE_GRAPHIC_HEIGHT - 2 * TEXT_PAD_Y,
  };
}

/** Luminance relative WCAG d'une couleur sRGB 0–255. */
export function relativeLuminance(r: number, g: number, b: number): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** Rapport de contraste WCAG (1 à 21) entre deux luminances. */
export function contrastRatio(a: number, b: number): number {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Seuil WCAG AA pour du grand texte (le titre et les badges en gras). */
export const MIN_TEXT_CONTRAST = 3;
/** Part de la colonne de texte sous ce seuil au-delà de laquelle on avertit. */
export const LOW_CONTRAST_WARN_SHARE = 0.15;

export function hexToRgb(hex: string): [number, number, number] {
  const m = HEX.test(hex) ? hex : "#ffffff";
  return [
    parseInt(m.slice(1, 3), 16),
    parseInt(m.slice(3, 5), 16),
    parseInt(m.slice(5, 7), 16),
  ];
}

/**
 * Part (0–1) des pixels RGB de la colonne de texte dont le contraste avec la
 * couleur du texte est sous MIN_TEXT_CONTRAST.
 */
export function lowContrastShare(
  pixels: Uint8Array,
  channels: number,
  textColor: string,
): number {
  const text = relativeLuminance(...hexToRgb(textColor));
  let low = 0;
  let total = 0;
  for (let i = 0; i + 2 < pixels.length; i += channels) {
    total++;
    if (
      contrastRatio(
        text,
        relativeLuminance(pixels[i], pixels[i + 1], pixels[i + 2]),
      ) < MIN_TEXT_CONTRAST
    ) {
      low++;
    }
  }
  return total === 0 ? 0 : low / total;
}

/** Couleur claire ? (pour choisir le style des badges). */
export function isLightColor(hex: string): boolean {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 150;
}
