import { Document, Page, Path, StyleSheet, Svg, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { qrMatrix, qrPath, qrViewBoxSize, toSheets, type QrCode } from "../../domain/qr";
import { PDF_FONT_FAMILY, registerPdfFonts } from "./fonts";

/**
 * MENU-08 · PDF A4 con tarjetas A6 (2 × 2 por hoja) para un portacartas de mesa (vista D13):
 * nombre del local, "Escanea para ver la carta", el QR, la mesa y la dirección corta por si el
 * móvil no lee el código. Líneas de corte discontinuas entre tarjetas.
 */

const INK = "#14281F";
const MUTE = "#4B6158";
const CUT = "#C9D6CF";

// A4 en puntos; una A6 es justo la cuarta parte.
const A4 = { width: 595.28, height: 841.89 };
// Un poco por debajo de la mitad: con el redondeo, la segunda fila saltaría a otra hoja.
const CARD = { width: Math.floor(A4.width / 2), height: Math.floor(A4.height / 2) };
const QR_SIZE = 190;

const styles = StyleSheet.create({
  page: { fontFamily: PDF_FONT_FAMILY, color: INK, flexDirection: "row", flexWrap: "wrap" },
  card: {
    width: CARD.width,
    height: CARD.height,
    paddingHorizontal: 28,
    paddingVertical: 30,
    alignItems: "center",
    justifyContent: "space-between",
    borderStyle: "dashed",
    borderColor: CUT,
    borderWidth: 0,
  },
  venue: { fontSize: 20, fontWeight: 700, textAlign: "center", lineHeight: 1.1, maxLines: 2 },
  scan: { fontSize: 12.5, textAlign: "center", marginTop: 6 },
  table: { fontSize: 26, fontWeight: 700, textAlign: "center", lineHeight: 1.1, maxLines: 1 },
  paper: { fontSize: 9.5, color: MUTE, textAlign: "center" },
  url: { fontSize: 9, color: MUTE, textAlign: "center", marginTop: 3 },
});

export interface QrCardTexts {
  scan: string;
  table: (label: string) => string;
  paper: string;
  title: string;
}

interface Props {
  venueName: string;
  shortUrl: string;
  codes: readonly QrCode[];
  texts: QrCardTexts;
}

function QrImage({ url }: { url: string }) {
  const matrix = qrMatrix(url);
  const size = qrViewBoxSize(matrix);
  return (
    <Svg width={QR_SIZE} height={QR_SIZE} viewBox={`0 0 ${size} ${size}`}>
      <Path d={qrPath(matrix)} fill="#000000" />
    </Svg>
  );
}

function Card({ index, code, venueName, shortUrl, texts }: { index: number; code: QrCode; venueName: string; shortUrl: string; texts: QrCardTexts }) {
  // Línea de corte a la derecha de la columna izquierda y debajo de la fila de arriba.
  const cut = { borderRightWidth: index % 2 === 0 ? 0.75 : 0, borderBottomWidth: index < 2 ? 0.75 : 0 };
  return (
    <View style={[styles.card, cut]} wrap={false}>
      <View style={{ alignItems: "center" }}>
        <Text style={styles.venue}>{venueName}</Text>
        <Text style={styles.scan}>{texts.scan}</Text>
      </View>
      <QrImage url={code.url} />
      <View style={{ alignItems: "center", gap: 6 }}>
        {code.table !== null ? <Text style={styles.table}>{texts.table(code.table)}</Text> : null}
        <View style={{ alignItems: "center" }}>
          <Text style={styles.paper}>{texts.paper}</Text>
          <Text style={styles.url}>{shortUrl}</Text>
        </View>
      </View>
    </View>
  );
}

export function QrCardsDocument({ venueName, shortUrl, codes, texts }: Props) {
  return (
    <Document title={texts.title} author={venueName} creator="Cubierto" producer="Cubierto" language="es">
      {toSheets(codes).map((sheet, sheetIndex) => (
        <Page key={sheetIndex} size="A4" style={styles.page}>
          {sheet.map((code, index) => (
            <Card key={code.code} index={index} code={code} venueName={venueName} shortUrl={shortUrl} texts={texts} />
          ))}
        </Page>
      ))}
    </Document>
  );
}

export async function renderQrCardsPdf(props: Props): Promise<Buffer> {
  registerPdfFonts();
  return renderToBuffer(<QrCardsDocument {...props} />);
}
