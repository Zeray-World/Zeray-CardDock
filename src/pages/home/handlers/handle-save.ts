// 从 src/pages/HomePage.tsx 的 HomePage 拆分：问候语草稿保存处理
import {
  loadGreetingSettings,
  saveGreetingSettings,
  readGreetingSettingsSync,
  normalizeGreeting,
  normalizeGreetingList,
  normalizeInterval,
  nextGreetingIndex,
  GREETING_COLOR_VALUES,
  type GreetingSettings,
  type GreetingColor,
} from "@/lib/greeting-rotation";

export async function HandleSaveLogic(deps: Record<string, any>, ) {
  const { computeDefaultGreeting, draft, greetingIndex, greetingList, greetingSettingsRef, persistGreeting, setGreetingIndex, setGreetingList, setGreetingText, setIsEditing } = deps;
const value = normalizeGreeting(draft) ?? "";
    const nextList = [...greetingList];

    if (!nextList.length) {
      if (value) nextList.push(value);
    } else if (value) {
      nextList[greetingIndex] = value;
    } else {
      nextList.splice(greetingIndex, 1);
    }

    const nextSettings: GreetingSettings = {
      list: normalizeGreetingList(nextList),
      interval: greetingSettingsRef.current.interval,
      mode: greetingSettingsRef.current.mode,
      color: greetingSettingsRef.current.color,
    };
    await saveGreetingSettings(nextSettings);
    // 同时清掉旧版单条键，避免两套数据打架
    await persistGreeting("");

    greetingSettingsRef.current = nextSettings;
    setGreetingList(nextSettings.list);
    const idx = Math.min(greetingIndex, Math.max(0, nextSettings.list.length - 1));
    setGreetingIndex(idx);
    setGreetingText(nextSettings.list[idx] ?? computeDefaultGreeting());
    setIsEditing(false);
    window.dispatchEvent(new CustomEvent("home-greetings-changed"));
  
}
