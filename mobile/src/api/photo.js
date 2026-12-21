/* Foto da nota fiscal ou da etiqueta: câmera ou galeria (expo-image-picker) e
   redução para JPEG antes do envio (expo-image-manipulator). A foto nunca é
   guardada: vai para a API, que só devolve os dados lidos. Exige o APK 1.5.0. */
import * as ImagePicker from "expo-image-picker";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";

/* Lado maior em px e qualidade: a nota precisa de letra legível; a etiqueta,
   menos. ~1 MB e ~0,5 MB por foto (o servidor aceita até 4 MB). */
const PRESETS = {
  receipt: { maxSide: 1600, compress: 0.7 },
  tag: { maxSide: 1280, compress: 0.6 },
};

async function shrink(asset, { maxSide, compress }) {
  const ctx = ImageManipulator.manipulate(asset.uri);
  const w = asset.width || 0;
  const h = asset.height || 0;
  if (Math.max(w, h) > maxSide) ctx.resize(w >= h ? { width: maxSide } : { height: maxSide });
  const img = await ctx.renderAsync();
  const out = await img.saveAsync({ compress, format: SaveFormat.JPEG });
  return out.uri;
}

/* Devolve os caminhos das fotos já reduzidas, ou [] se a pessoa cancelou.
   Permissão negada vira erro com a explicação (a tela mostra). */
export async function pickPhotos({ source = "camera", max = 1, preset = "receipt" } = {}) {
  if (source === "camera") {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw new Error("Sem permissão para a câmera. Libere em Configurações › Apps › Meu financeiro › Permissões.");
  }
  const options = { mediaTypes: ["images"], quality: 1, exif: false };
  const result =
    source === "camera"
      ? await ImagePicker.launchCameraAsync(options)
      : await ImagePicker.launchImageLibraryAsync({ ...options, allowsMultipleSelection: max > 1, selectionLimit: max });
  if (result.canceled || !result.assets?.length) return [];
  const uris = [];
  for (const a of result.assets.slice(0, max)) uris.push(await shrink(a, PRESETS[preset]));
  return uris;
}
