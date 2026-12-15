import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatStreamEvent,
  StreamJsonParser,
} from "../core/entities/utility/StreamJsonParser.ts";

describe("StreamJsonParser", () => {
  it("1 チャンクの複数行と複数チャンクに跨る行を扱える", () => {
    const p = new StreamJsonParser();
    const a = {
      type: "assistant",
      message: { content: [{ type: "text", text: "hi" }] },
    };
    const r = { type: "result", result: "ok" };
    const s = `${JSON.stringify(a)}\n${JSON.stringify(r)}\n`;
    const out = [...p.push(s.slice(0, 10)), ...p.push(s.slice(10))];
    assert.deepEqual(out, ["[assistant] hi"]);
    assert.deepEqual(p.getResult(), r);
  });

  it("空行・非 JSON 行で例外を投げない", () => {
    const p = new StreamJsonParser();
    assert.doesNotThrow(() => p.push("\n\nnot json\n{broken\n"));
    assert.equal(p.getResult(), null);
  });

  it("最新の result のみ保持し、flush で末尾行も処理する", () => {
    const p = new StreamJsonParser();
    p.push('{"type":"result","result":"a"}\n{"type":"result","result":"b"}');
    p.flush();
    assert.equal(p.getResult()?.result, "b");
  });

  it("末尾プレビューは上限文字数でトリムされる", () => {
    const p = new StreamJsonParser(50);
    for (let i = 0; i < 100; i++) p.push(`line-${i}\n`);
    assert.ok(p.getTailPreview().length <= 50);
    assert.ok(p.getTailPreview().endsWith("line-99\n"));
  });

  it("result が無い場合は null", () => {
    const p = new StreamJsonParser();
    p.push('{"type":"system"}\n');
    assert.equal(p.getResult(), null);
  });
});

describe("formatStreamEvent", () => {
  it("assistant テキストと tool_use を 1 行に整形する", () => {
    const s = formatStreamEvent({
      type: "assistant",
      message: {
        content: [
          { type: "text", text: "a\nb" },
          { type: "tool_use", name: "Read", input: { path: "x" } },
        ],
      },
    });
    assert.equal(s, '[assistant] a b | [tool_use] Read {"path":"x"}');
  });

  it("未知イベントは空文字を返す", () => {
    assert.equal(formatStreamEvent({ type: "system" }), "");
    assert.equal(formatStreamEvent(null), "");
    assert.equal(formatStreamEvent("x"), "");
  });
});
