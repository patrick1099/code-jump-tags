import { describe, it, expect } from "vitest";
import {
  similarity,
  similarityIfClose,
  SIMILARITY_THRESHOLD,
  MAX_CMP_LEN,
  findAnchorLine,
  matchAnchor
} from "../../src/lodestar/relocate";

// 带种子的伪随机，失败时能复现
function rng(seed: number): () => number {
  let x = seed >>> 0;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 0x100000000;
  };
}

function randomString(r: () => number, len: number, alphabet: string): string {
  let s = "";
  for (let i = 0; i < len; i++) s += alphabet[Math.floor(r() * alphabet.length)];
  return s;
}

// 在 base 上做 edits 次随机的增/删/改，造出「差一点」的串，专门压阈值边界
function mutate(r: () => number, base: string, edits: number, alphabet: string): string {
  let s = base;
  for (let e = 0; e < edits; e++) {
    const pos = Math.floor(r() * (s.length + 1));
    const ch = alphabet[Math.floor(r() * alphabet.length)];
    const op = Math.floor(r() * 3);
    if (op === 0) s = s.slice(0, pos) + ch + s.slice(pos);
    else if (op === 1 && s.length > 0) s = s.slice(0, pos) + s.slice(pos + 1);
    else if (s.length > 0) s = s.slice(0, pos) + ch + s.slice(pos + 1);
  }
  return s;
}

function expectEquivalent(a: string, b: string): void {
  const slow = similarity(a, b);
  const fast = similarityIfClose(a, b);
  const slowOk = slow >= SIMILARITY_THRESHOLD;
  expect(fast >= SIMILARITY_THRESHOLD, `${JSON.stringify(a)} vs ${JSON.stringify(b)}`).toBe(slowOk);
  if (slowOk) expect(fast).toBe(slow);
}

describe("similarityIfClose 与 similarity 在阈值判定上等价", () => {
  it("随机近似串（压阈值边界）", () => {
    const r = rng(20260930);
    const alphabet = "ab c(){};=_x0";
    for (let i = 0; i < 20000; i++) {
      const base = randomString(r, 1 + Math.floor(r() * 60), alphabet);
      const other = mutate(r, base, Math.floor(r() * 10), alphabet);
      expectEquivalent(base, other);
      expectEquivalent(other, base);
    }
  });

  it("超过比较上限的长行（两边都按前 MAX_CMP_LEN 个字符比）", () => {
    const r = rng(7);
    const alphabet = "abcdef ";
    for (let i = 0; i < 300; i++) {
      const base = randomString(r, MAX_CMP_LEN - 20 + Math.floor(r() * 80), alphabet);
      const other = mutate(r, base, Math.floor(r() * 30), alphabet);
      expectEquivalent(base, other);
      expectEquivalent(other, base);
    }
  });

  // 随机修改次数不等于实际编辑距离（可能增删抵消），这几条把边界钉死
  it("卡在阈值边界上的固定用例", () => {
    const a = (n: number) => "a".repeat(n);
    const b = (n: number) => "b".repeat(n);
    // 距离 20、最长 200，恰好 0.9；路径贴着带子边缘走
    expect(similarityIfClose(a(180), b(20) + a(180))).toBe(0.9);
    expect(similarityIfClose(b(20) + a(180), a(180))).toBe(0.9);
    // 长度差 21 刚超过 k=20（两边都截到 200 后比）
    expect(similarityIfClose(a(179), b(21) + a(179))).toBe(-1);
    // 距离等于 k=20，但分数只有 1-20/199≈0.8995，差一点
    expect(similarityIfClose(a(199), a(179) + b(20))).toBe(-1);
    expect(similarity(a(199), a(179) + b(20))).toBeLessThan(SIMILARITY_THRESHOLD);
    // 第 201 个字符起不参与比较
    expect(similarityIfClose(a(200) + "x", a(200) + "y")).toBe(1);
    for (const [x, y] of [
      [a(180), b(20) + a(180)],
      [a(179), b(21) + a(179)],
      [a(199), a(179) + b(20)],
      [a(200) + "x", a(200) + "y"]
    ]) {
      expectEquivalent(x, y);
      expectEquivalent(y, x);
    }
  });

  it("空串与完全无关的串", () => {
    expectEquivalent("", "");
    expectEquivalent("", "abc");
    expectEquivalent("abc", "");
    expectEquivalent("uint8_t len = buf[0];", "}");
    expectEquivalent("abcdefghij", "abcdefghik");
  });
});

describe("逐行查找用快速版后结果不变", () => {
  const lines = [
    "static void foo(void)",
    "{",
    "    uint8_t len = buf[0];",
    "    uint8_t len = buf[1];",
    "    if (len > 10) return;",
    "}",
    "",
    "    uint8_t len = buf[0];"
  ];
  const text = lines.join("\n");

  it("同样相似时离得近的胜出", () => {
    expect(findAnchorLine(text, 5, "uint8_t len = buf[0];")).toBe(3);
    expect(findAnchorLine(text, 7, "uint8_t len = buf[0];")).toBe(8);
  });

  it("整份都找不到时仍判为 lost", () => {
    expect(matchAnchor(text, 2, "completely different line", "another one").status).toBe("lost");
  });

  it("同一份文本连续查询和换一份文本查询都正确（行缓存不串）", () => {
    expect(findAnchorLine(text, 1, "if (len > 10) return;")).toBe(5);
    const shifted = "// header\n" + text;
    expect(findAnchorLine(shifted, 1, "if (len > 10) return;")).toBe(6);
    expect(findAnchorLine(text, 1, "if (len > 10) return;")).toBe(5);
  });
});
