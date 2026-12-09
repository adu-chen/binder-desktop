import { describe, expect, it } from "vitest";
import { BitReader, BitWriter, MtxError } from "./lzcomp";

// covers: BR-PRV-DATA-006
describe("预览字体解码结构契约", () => {
  it("位写入后可被位读取器还原", () => {
    const writer = new BitWriter();
    writer.writeValue(0b1011, 4);
    writer.writeValue(0b0110, 4);
    const reader = new BitReader(writer.bytes());
    expect(reader.readValue(4)).toBe(0b1011);
    expect(reader.readValue(4)).toBe(0b0110);
  });

  it("越界读取抛显式 MtxError", () => {
    const reader = new BitReader(new Uint8Array([]));
    expect(() => reader.readValue(1)).toThrow(MtxError);
  });
});
