import i18n from "i18next";
import { initReactI18next } from "react-i18next";

/**
 * 只有中文
 * --------
 * 之前这里是 6 语言 + 系统语言探测 + 运行时切换的整套机制，但设置页的
 * 语言下拉框根本切不动界面（切了不重渲染），所以整套多语言机制被删掉，
 * 只保留中文。
 *
 * 保留 i18next 是为了不重写全站 t("...") 调用；文案仍然在
 * `src/locales/zh.json`，加新功能时往里加 key 即可。
 */
export const LANGUAGE = "zh";

const FALLBACK_LNG = "zh";

async function initI18n() {
  const { default: zh } = await import("@/locales/zh.json");

  await i18n.use(initReactI18next).init({
    resources: {
      [LANGUAGE]: { translation: zh },
    },
    lng: LANGUAGE,
    fallbackLng: FALLBACK_LNG,
    supportedLngs: [LANGUAGE],
    interpolation: {
      escapeValue: false,
    },
  });

  return i18n;
}

void initI18n();

export default i18n;
