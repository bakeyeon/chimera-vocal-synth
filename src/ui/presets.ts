/**
 * Ready-made language profiles for Rules (public/data/rules/): a language's inventory after its
 * "Illustration of the IPA", and letter rules where its spelling is close enough to its sounds.
 * Found by any of their names, so typing 한국어 or Deutsch in the Language box offers one.
 */
export interface Preset {
  name: string;
  /** under public/data/rules/ */
  file: string;
  /** other names it is found by (lowercase) */
  aliases: string[];
}

export const PRESETS: Preset[] = [
  { name: "English", file: "presets/english.csv", aliases: ["english", "영어", "american english", "en"] },
  { name: "Korean", file: "presets/korean.csv", aliases: ["korean", "한국어", "조선말", "ko"] },
  { name: "Japanese", file: "presets/japanese.csv", aliases: ["japanese", "일본어", "日本語", "ja"] },
  { name: "Mandarin", file: "presets/mandarin.csv", aliases: ["mandarin", "chinese", "중국어", "普通话", "汉语", "中文", "zh"] },
  { name: "Spanish", file: "presets/spanish.csv", aliases: ["spanish", "스페인어", "español", "espanol", "es"] },
  { name: "German", file: "presets/german.csv", aliases: ["german", "독일어", "deutsch", "de"] },
  { name: "French", file: "presets/french.csv", aliases: ["french", "프랑스어", "français", "francais", "fr"] },
  { name: "Turkish", file: "presets/turkish.csv", aliases: ["turkish", "터키어", "튀르키예어", "türkçe", "turkce", "tr"] },
  { name: "Russian", file: "presets/russian.csv", aliases: ["russian", "러시아어", "русский", "ru"] },
  { name: "Fe'fe'", file: "fefe-ngangoum2015.csv", aliases: ["fe'fe'", "fefe", "fɛʔfɛʔ", "페페어", "nufi", "bamileke"] },
];

/** the preset a typed name means, or null */
export function presetFor(name: string): Preset | null {
  const n = name.trim().toLowerCase().normalize("NFC");
  if (!n) return null;
  return PRESETS.find((p) => p.name.toLowerCase() === n || p.aliases.includes(n)) ?? null;
}
