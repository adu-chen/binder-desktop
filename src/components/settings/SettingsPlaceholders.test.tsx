// @vitest-environment node
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SettingCard, SettingRow } from "./SettingsPlaceholders";

// covers: BR-SYS-DATA-016
describe("设置页视图契约", () => {
  it("SettingCard 渲染标题、说明、徽标与内容", () => {
    const html = renderToStaticMarkup(
      <SettingCard title="模型设置" description="选择默认模型" badge="Beta">
        <span>内容</span>
      </SettingCard>,
    );
    expect(html).toContain("模型设置");
    expect(html).toContain("选择默认模型");
    expect(html).toContain("Beta");
    expect(html).toContain("内容");
  });

  it("SettingRow 渲染标签、提示与控件", () => {
    const html = renderToStaticMarkup(
      <SettingRow label="主题" hint="跟随系统" control={<span>暗色</span>} />,
    );
    expect(html).toContain("主题");
    expect(html).toContain("跟随系统");
    expect(html).toContain("暗色");
  });
});
