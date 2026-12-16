/**
 * 字体共享辅助：用 FontFace API 注册一个自定义字体（font-context 使用）
 */

/** 用 FontFace API 注册一个字体 */
export async function registerFontFace(name: string, base64Data: string, format: string) {
  try {
    const fontFace = new FontFace(
      name,
      `url(data:font/${format === "opentype" ? "opentype" : format};base64,${base64Data})`
    );
    await fontFace.load();
    document.fonts.add(fontFace);
  } catch (error) {
    console.error(`Failed to register font "${name}":`, error);
  }
}
