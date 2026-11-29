/**
 * Numbers in Speak's text said as words, in the language of the script around them (they said
 * nothing before: no reader has words for digits).
 */
import { describe, expect, test } from "bun:test";
import { numberLang, spellNumbers } from "../src/ui/numbers.ts";

describe("numbers", () => {
  test("English, with thousands commas and a decimal point", () => {
    expect(spellNumbers("I have 3 cats", "en")).toBe("I have three cats");
    expect(spellNumbers("1,234", "en")).toBe("one thousand two hundred thirty-four");
    expect(spellNumbers("2026", "en")).toBe("two thousand twenty-six");
    expect(spellNumbers("3.14", "en")).toBe("three point one four");
    expect(spellNumbers("0 and 1000000", "en")).toBe("zero and one million");
  });

  test("Korean (Sino-Korean): no 일 before 십 백 천, 10000 is 만", () => {
    expect(spellNumbers("123", "ko")).toBe("백이십삼");
    expect(spellNumbers("10000원", "ko")).toBe("만 원");
    expect(spellNumbers("20260", "ko")).toBe("이만 이백육십");
    expect(spellNumbers("3.5", "ko")).toBe("삼 점 오");
  });

  test("Japanese with its sound changes", () => {
    expect(spellNumbers("300", "ja")).toBe("さんびゃく");
    expect(spellNumbers("600", "ja")).toBe("ろっぴゃく");
    expect(spellNumbers("8000", "ja")).toBe("はっせん");
    expect(spellNumbers("14", "ja")).toBe("じゅうよん");
    expect(spellNumbers("10000", "ja")).toBe("いちまん");
  });

  test("Mandarin: 十一, 一百零一, 两百, 一万零五百", () => {
    expect(spellNumbers("11", "zh")).toBe("十一");
    expect(spellNumbers("101", "zh")).toBe("一百零一");
    expect(spellNumbers("200", "zh")).toBe("两百");
    expect(spellNumbers("10500", "zh")).toBe("一万零五百");
    expect(spellNumbers("20000", "zh")).toBe("两万");
  });

  test("Russian: the scale word agrees with the number, stress marked", () => {
    expect(spellNumbers("1000", "ru")).toBe("ты́сяча");
    expect(spellNumbers("2000", "ru")).toBe("две ты́сячи");
    expect(spellNumbers("5000", "ru")).toBe("пять ты́сяч");
    expect(spellNumbers("21", "ru")).toBe("два́дцать оди́н");
    expect(spellNumbers("12000", "ru")).toBe("двена́дцать ты́сяч");
  });

  test("Turkish: yüz and bin alone", () => {
    expect(spellNumbers("100", "tr")).toBe("yüz");
    expect(spellNumbers("1000", "tr")).toBe("bin");
    expect(spellNumbers("1923", "tr")).toBe("bin dokuz yüz yirmi üç");
  });

  test("the script around a number picks its language", () => {
    expect(numberLang("사과 3개")).toBe("ko");
    expect(numberLang("りんご 3こ")).toBe("ja");
    expect(numberLang("3个苹果")).toBe("zh");
    expect(numberLang("3 яблока")).toBe("ru");
    expect(numberLang("3 apples")).toBe("en");
    expect(numberLang("3 elma", "tr")).toBe("tr");
  });
});
