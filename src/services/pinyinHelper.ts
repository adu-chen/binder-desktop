import { pinyin } from "pinyin-pro";

export type PinyinToneMode = "symbol" | "none" | "toneOnly";

export interface PinyinCharEntry {
  char: string;
  isHan: boolean;
  reading: string;
  candidates: string[];
}

const HAN_CHAR_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;

const TONE_MAP: Record<string, readonly [string, string, string, string, string]> = {
  a: ["a", "ā", "á", "ǎ", "à"],
  o: ["o", "ō", "ó", "ǒ", "ò"],
  e: ["e", "ē", "é", "ě", "è"],
  i: ["i", "ī", "í", "ǐ", "ì"],
  u: ["u", "ū", "ú", "ǔ", "ù"],
  ü: ["ü", "ǖ", "ǘ", "ǚ", "ǜ"],
};

const DIACRITIC_TO_BASE_AND_TONE: Record<string, [string, 1 | 2 | 3 | 4]> = {
  ā: ["a", 1], á: ["a", 2], ǎ: ["a", 3], à: ["a", 4],
  ō: ["o", 1], ó: ["o", 2], ǒ: ["o", 3], ò: ["o", 4],
  ē: ["e", 1], é: ["e", 2], ě: ["e", 3], è: ["e", 4],
  ī: ["i", 1], í: ["i", 2], ǐ: ["i", 3], ì: ["i", 4],
  ū: ["u", 1], ú: ["u", 2], ǔ: ["u", 3], ù: ["u", 4],
  ǖ: ["ü", 1], ǘ: ["ü", 2], ǚ: ["ü", 3], ǜ: ["ü", 4],
};

export const TONE_SYMBOLS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: "",
  1: "ˉ",
  2: "ˊ",
  3: "ˇ",
  4: "ˋ",
};

/** 去除拼音音节上的声调符号（保留 ü），并可选返回原声调号（0-4）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-326
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=NumberedSyllable | out=TonelessSyllable | does_not=own_decision
 */
export function stripSyllableTone(syllable: string): { plain: string; tone: 0 | 1 | 2 | 3 | 4 } {
  let tone: 0 | 1 | 2 | 3 | 4 = 0;
  let plain = "";
  for (const ch of syllable) {
    const mapped = DIACRITIC_TO_BASE_AND_TONE[ch];
    if (mapped) {
      plain += mapped[0];
      tone = mapped[1];
    } else if (ch === "v") {
      plain += "ü";
    } else {
      plain += ch;
    }
  }
  return { plain, tone };
}

/** 按标准汉语拼音标调规则（有 a 找 a，没 a 找 o e，i u 并列标在后）为单个音节标上 0-4 声调。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-327
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=TonelessSyllableAndTone | out=TonedSyllable | does_not=own_decision
 */
export function applyToneToSyllable(raw: string, tone: 0 | 1 | 2 | 3 | 4): string {
  const { plain } = stripSyllableTone(raw.trim().replace(/[0-5]$/, ""));
  if (!plain || tone === 0) return plain;
  const lower = plain.toLowerCase();
  let targetIdx = -1;
  if (lower.includes("a")) {
    targetIdx = lower.indexOf("a");
  } else if (lower.includes("o")) {
    targetIdx = lower.indexOf("o");
  } else if (lower.includes("e")) {
    targetIdx = lower.indexOf("e");
  } else if (lower.includes("iu")) {
    targetIdx = lower.indexOf("u");
  } else if (lower.includes("ui")) {
    targetIdx = lower.indexOf("i");
  } else {
    for (const v of ["i", "u", "ü"]) {
      const idx = lower.indexOf(v);
      if (idx !== -1) {
        targetIdx = idx;
        break;
      }
    }
  }
  if (targetIdx === -1) return plain;
  const vowel = lower[targetIdx];
  const table = TONE_MAP[vowel];
  if (!table) return plain;
  const marked = table[tone];
  return plain.slice(0, targetIdx) + marked + plain.slice(targetIdx + 1);
}

/** 将「字母+数字」自动转换为带声调拼音（如 pin1 -> pīn, lv4 -> lǜ, zhong1 guo2 -> zhōng guó）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-328
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=NumberedPinyinText | out=NormalizedPinyin | does_not=own_decision
 */
export function normalizeNumberedPinyin(input: string): string {
  return input.replace(/([a-zA-ZüÜvV]+)([1-4])/g, (_, syl: string, num: string) =>
    applyToneToSyllable(syl, Number(num) as 1 | 2 | 3 | 4),
  );
}

/** 将带声调拼音转换为指定声调输出模式（symbol / none / toneOnly）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-329
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=TonedSyllableAndMode | out=FormattedSyllable | does_not=own_decision
 */
export function formatSyllableByMode(syllable: string, mode: PinyinToneMode): string {
  if (!syllable) return "";
  if (mode === "symbol") return syllable;
  const { plain, tone } = stripSyllableTone(syllable);
  if (mode === "none") return plain;
  return TONE_SYMBOLS[tone];
}

/**
 * 离线自动注音（支持词组级多音字消歧，并为每个多音字提供全部候选读音列表）。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-330
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ChineseTextAndOptions | out=PinyinEntryList | does_not=own_decision
 */
export function buildPinyinEntries(text: string, mode: PinyinToneMode = "symbol"): PinyinCharEntry[] {
  const chars = Array.from(text);
  if (chars.length === 0) return [];
  const phraseReadings = pinyin(text, { type: "array", toneType: "symbol" });

  return chars.map((char, idx) => {
    const isHan = HAN_CHAR_RE.test(char);
    if (!isHan) {
      return { char, isHan: false, reading: "", candidates: [] };
    }
    const primarySymbol = phraseReadings[idx] ?? pinyin(char, { toneType: "symbol" });
    const rawMultiple = pinyin(char, { multiple: true, type: "array", toneType: "symbol" });
    const uniqueSymbols = Array.from(new Set([primarySymbol, ...rawMultiple].filter(Boolean)));
    const reading = formatSyllableByMode(primarySymbol, mode);
    const candidates = Array.from(new Set(uniqueSymbols.map((s) => formatSyllableByMode(s, mode)).filter(Boolean)));
    return {
      char,
      isHan: true,
      reading,
      candidates: candidates.length ? candidates : [reading].filter(Boolean),
    };
  });
}
