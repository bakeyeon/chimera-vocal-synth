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

describe("counted things and ordinals", () => {
  test("Korean: native numbers before native counters, Sino before Sino ones", () => {
    expect(spellNumbers("사과 3개", "ko")).toBe("사과 세 개");
    expect(spellNumbers("학생 2명, 20살", "ko")).toBe("학생 두 명, 스무 살");
    expect(spellNumbers("11시 30분", "ko")).toBe("열한 시 삼십 분");
    expect(spellNumbers("3개월", "ko")).toBe("삼 개월");
    expect(spellNumbers("1500원", "ko")).toBe("천오백 원");
    expect(spellNumbers("100개", "ko")).toBe("백 개");
    expect(spellNumbers("1번째, 2번째, 21번째", "ko")).toBe("첫 번째, 두 번째, 스물한 번째");
  });

  test("English ordinals", () => {
    expect(spellNumbers("the 1st, 2nd, 3rd and 4th", "en")).toBe("the first, second, third and fourth");
    expect(spellNumbers("22nd, 12th, 20th, 101st", "en")).toBe("twenty-second, twelfth, twentieth, one hundred first");
  });

  test("Mandarin: 两 before a measure word, 二 elsewhere", () => {
    expect(spellNumbers("2个苹果", "zh")).toBe("两个苹果");
    expect(spellNumbers("第2", "zh")).toBe("第 二");
    expect(spellNumbers("12个", "zh")).toBe("十二 个");
  });

  test("Japanese counters in kana, with their sound changes", () => {
    expect(spellNumbers("りんご3つ", "ja")).toBe("りんご みっつ");
    expect(spellNumbers("1人と4人", "ja")).toBe("ひとり と よにん");
    expect(spellNumbers("6個", "ja")).toBe("ろっこ");
    expect(spellNumbers("3本", "ja")).toBe("さんぼん");
    expect(spellNumbers("20歳", "ja")).toBe("はたち");
  });
});

describe("Korean 번: a label or a count", () => {
  test("a label (before the noun it names, or after 제) is Sino; a count of times is native", () => {
    expect(spellNumbers("1번 출구", "ko")).toBe("일 번 출구");
    expect(spellNumbers("3번 버스를 두 번 탔어요", "ko")).toBe("삼 번 버스를 두 번 탔어요");
    expect(spellNumbers("제3번", "ko")).toBe("제삼 번");
    expect(spellNumbers("3번 했어요", "ko")).toBe("세 번 했어요");
    expect(spellNumbers("5번 문제", "ko")).toBe("오 번 문제");
  });
});

describe("Russian ordinals", () => {
  test("gender from the written ending, stress marked, compounds ordinal only at the end", () => {
    expect(spellNumbers("1-й урок", "ru")).toBe("пе́рвый урок");
    expect(spellNumbers("2-я неделя", "ru")).toBe("втора́я неделя");
    expect(spellNumbers("3-е место", "ru")).toBe("тре́тье место");
    expect(spellNumbers("21-й век", "ru")).toBe("два́дцать пе́рвый век");
    expect(spellNumbers("40-й", "ru")).toBe("сороково́й");
    expect(spellNumbers("115-й", "ru")).toBe("сто пятна́дцатый");
    // the other cases by their written ending
    expect(spellNumbers("5-го мая", "ru")).toBe("пя́того мая");
    expect(spellNumbers("2-му", "ru")).toBe("второ́му");
    expect(spellNumbers("в 3-м", "ru")).toBe("в тре́тьем");
    expect(spellNumbers("в 90-х", "ru")).toBe("в девяно́стых");
    expect(spellNumbers("3-ю", "ru")).toBe("тре́тью");
  });
});
