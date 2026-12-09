// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { getResolvedTheme, getThemePreference, setThemePreference } from "./themeStore";

// covers: BR-SYS-DATA-014
describe("themeStore 界面偏好持久化", () => {
  beforeEach(() => localStorage.clear());

  it("设置偏好后读取一致，且解析主题不改变偏好", () => {
    setThemePreference("dark");
    expect(getThemePreference()).toBe("dark");
    const before = getThemePreference();
    expect(getResolvedTheme()).toBe("dark");
    expect(getThemePreference()).toBe(before);
  });
});
