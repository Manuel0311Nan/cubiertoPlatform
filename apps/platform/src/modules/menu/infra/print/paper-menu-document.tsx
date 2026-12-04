import { Document, Page, Path, StyleSheet, Svg, Text, View, renderToBuffer } from "@react-pdf/renderer";
import type { AllergenKey, MenuTagKey } from "../../domain/allergens";
import type { PaperFormat } from "../../domain/paper-menu";
import { joinList } from "../../domain/paper-menu";
import { formatPrice } from "../../domain/price-format";
import type { PublicItem, PublicMenu } from "../../domain/public";
import { qrMatrix, qrPath, qrViewBoxSize } from "../../domain/qr";
import { PDF_FONT_FAMILY, registerPdfFonts } from "./fonts";

/**
 * MENU-10 · Carta en papel (A4 o A5): secciones, platos, precios con IVA y alérgenos de cada
 * plato, el QR general en una esquina con "También en tu móvil" y la fecha al pie. Un plato
 * agotado hoy sale igual: el papel dura más que el servicio.
 */

const INK = "#14281F";
const MUTE = "#4B6158";
const LINE = "#C9D6CF";

/** A5 con la misma composición que A4, un poco más pequeña. */
const SCALE: Record<PaperFormat, number> = { a4: 1, a5: 0.78 };

function stylesFor(format: PaperFormat) {
  const k = SCALE[format];
  const margin = format === "a4" ? 50 : 32;
  return StyleSheet.create({
    // lineHeight va en cada texto y no en la página: con él en la página, react-pdf no pinta el número de hoja (`render`).
    page: {
      fontFamily: PDF_FONT_FAMILY,
      color: INK,
      fontSize: 10.5 * k,
      paddingTop: margin,
      paddingHorizontal: margin,
      paddingBottom: margin + 22 * k,
    },
    header: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "flex-start",
      gap: 16 * k,
      marginBottom: 18 * k,
    },
    venue: {
      fontSize: 11 * k,
      color: MUTE,
      fontWeight: 700,
      marginBottom: 2 * k,
    },
    title: { fontSize: 30 * k, fontWeight: 700, lineHeight: 1.05 },
    menuDescription: { lineHeight: 1.3, fontSize: 11 * k, color: MUTE, marginTop: 6 * k },
    setPrice: { fontSize: 20 * k, fontWeight: 700, marginTop: 6 * k },
    available: { fontSize: 10 * k, color: MUTE, marginTop: 4 * k },
    qrBox: { alignItems: "center", width: 74 * k },
    qrCaption: {
      fontSize: 7.5 * k,
      color: MUTE,
      textAlign: "center",
      marginTop: 3 * k,
    },
    section: { marginTop: 14 * k },
    sectionName: {
      fontSize: 15 * k,
      fontWeight: 700,
      paddingBottom: 3 * k,
      borderBottomWidth: 1,
      borderBottomColor: INK,
      marginBottom: 2 * k,
    },
    sectionDescription: { lineHeight: 1.3, fontSize: 10 * k, color: MUTE, marginBottom: 2 * k },
    item: {
      paddingVertical: 6 * k,
      borderBottomWidth: 0.5,
      borderBottomColor: LINE,
    },
    itemRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      gap: 12 * k,
    },
    itemName: { lineHeight: 1.3, fontSize: 11.5 * k, fontWeight: 700, flexShrink: 1 },
    tags: { fontSize: 8.5 * k, color: MUTE, fontWeight: 400 },
    prices: { alignItems: "flex-end" },
    price: { fontSize: 11.5 * k, fontWeight: 700 },
    priceLabel: { fontWeight: 400 },
    priceNote: { fontSize: 9.5 * k },
    description: { lineHeight: 1.3, color: MUTE, marginTop: 1 * k },
    allergens: { lineHeight: 1.3, fontSize: 9 * k, marginTop: 2 * k },
    mayContain: { lineHeight: 1.3, fontSize: 9 * k, color: MUTE },
    closing: { marginTop: 16 * k, fontSize: 9 * k, color: MUTE, gap: 2 * k },
    footer: {
      position: "absolute",
      bottom: margin / 2,
      left: margin,
      right: margin + 40,
      fontSize: 8 * k,
      color: MUTE,
    },
    pageNumber: {
      position: "absolute",
      bottom: margin / 2,
      right: margin,
      fontSize: 8 * k,
      color: MUTE,
    },
  });
}

type Styles = ReturnType<typeof stylesFor>;

export interface PaperMenuTexts {
  alsoOnPhone: string;
  allergens: (names: string) => string;
  noAllergens: string;
  mayContain: (names: string) => string;
  available: (when: string) => string;
  notice: string;
  vat: string;
  printed: (date: string) => string;
  page: (n: number, total: number) => string;
  allergenNames: Record<AllergenKey, string>;
  tagNames: Record<MenuTagKey, string>;
}

export interface PaperMenuProps {
  format: PaperFormat;
  venueName: string;
  menu: PublicMenu;
  /** "de lunes a viernes, de 13:00 a 16:00", o null si está siempre disponible. */
  availability: string | null;
  allergenNoticeExtra: string | null;
  qrUrl: string;
  printedOn: string;
  texts: PaperMenuTexts;
}

function Prices({ item, setMenu, s }: { item: PublicItem; setMenu: boolean; s: Styles }) {
  if (item.prices.length === 0 && !item.priceNote) return null;
  return (
    <View style={s.prices}>
      {item.prices.map((p, i) => (
        <Text key={i} style={s.price}>
          {p.label ? <Text style={s.priceLabel}>{`${p.label} `}</Text> : null}
          {setMenu ? `+${formatPrice(p.priceCents)}` : formatPrice(p.priceCents)}
        </Text>
      ))}
      {item.priceNote ? <Text style={item.prices.length > 0 ? s.priceNote : s.price}>{item.priceNote}</Text> : null}
    </View>
  );
}

function Item({ item, setMenu, s, texts }: { item: PublicItem; setMenu: boolean; s: Styles; texts: PaperMenuTexts }) {
  const allergens = item.allergens.map((a) => texts.allergenNames[a]);
  const traces = item.mayContain.map((a) => texts.allergenNames[a].toLowerCase());
  const tags = item.tags.map((tag) => texts.tagNames[tag]);
  return (
    <View style={s.item} wrap={false}>
      <View style={s.itemRow}>
        <Text style={s.itemName}>
          {item.name}
          {tags.length > 0 ? <Text style={s.tags}>{`  ${tags.join(" · ")}`}</Text> : null}
        </Text>
        <Prices item={item} setMenu={setMenu} s={s} />
      </View>
      {item.description ? <Text style={s.description}>{item.description}</Text> : null}
      <Text style={s.allergens}>{allergens.length > 0 ? texts.allergens(joinList(allergens)) : texts.noAllergens}</Text>
      {traces.length > 0 ? <Text style={s.mayContain}>{texts.mayContain(joinList(traces))}</Text> : null}
    </View>
  );
}

function Qr({ url, s, caption }: { url: string; s: Styles; caption: string }) {
  const matrix = qrMatrix(url);
  const size = qrViewBoxSize(matrix);
  return (
    <View style={s.qrBox}>
      <Svg width={s.qrBox.width} height={s.qrBox.width} viewBox={`0 0 ${size} ${size}`}>
        <Path d={qrPath(matrix)} fill="#000000" />
      </Svg>
      <Text style={s.qrCaption}>{caption}</Text>
    </View>
  );
}

export function PaperMenuDocument({ format, venueName, menu, availability, allergenNoticeExtra, qrUrl, printedOn, texts }: PaperMenuProps) {
  const s = stylesFor(format);
  const setMenu = menu.type === "SET_MENU";
  const sections = menu.sections.filter((section) => section.items.length > 0);
  return (
    <Document title={`${menu.name} · ${venueName}`} author={venueName} creator="Cubierto" producer="Cubierto" language="es">
      <Page size={format === "a4" ? "A4" : "A5"} style={s.page}>
        {/* Pie de cada hoja: dos textos fijos sueltos (un View fijo con un `render` dentro no se pinta). */}
        <Text style={s.footer} fixed>{`${venueName} · ${texts.printed(printedOn)} ${texts.vat}`}</Text>
        <Text style={s.pageNumber} fixed render={({ pageNumber, totalPages }) => texts.page(pageNumber, totalPages)} />
        <View>
          <View style={s.header}>
            <View style={{ flexShrink: 1 }}>
              <Text style={s.venue}>{venueName}</Text>
              <Text style={s.title}>{menu.name}</Text>
              {menu.description ? <Text style={s.menuDescription}>{menu.description}</Text> : null}
              {setMenu && menu.setPriceCents !== null ? <Text style={s.setPrice}>{formatPrice(menu.setPriceCents)}</Text> : null}
              {availability ? <Text style={s.available}>{texts.available(availability)}</Text> : null}
            </View>
            <Qr url={qrUrl} s={s} caption={texts.alsoOnPhone} />
          </View>

          {sections.map((section) => (
            <View key={section.id} style={s.section}>
              {/* El título no se queda solo al pie de una hoja: necesita sitio para algún plato. */}
              <View minPresenceAhead={60}>
                <Text style={s.sectionName}>{section.name}</Text>
                {section.description ? <Text style={s.sectionDescription}>{section.description}</Text> : null}
              </View>
              {section.items.map((item) => (
                <Item key={item.id} item={item} setMenu={setMenu} s={s} texts={texts} />
              ))}
            </View>
          ))}

          <View style={s.closing} wrap={false}>
            <Text>{texts.notice}</Text>
            {allergenNoticeExtra ? <Text>{allergenNoticeExtra}</Text> : null}
            <Text>{texts.vat}</Text>
          </View>
        </View>
      </Page>
    </Document>
  );
}

export async function renderPaperMenuPdf(props: PaperMenuProps): Promise<Buffer> {
  registerPdfFonts();
  return renderToBuffer(<PaperMenuDocument {...props} />);
}
