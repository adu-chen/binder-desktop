/**
 * 站点契约测试只读取 CSS/HTML 原文；项目未安装 @types/node。
 * 这里只声明用到的唯一 Node API，避免为一个测试引入类型依赖。
 */
declare module "node:fs" {
  export function readFileSync(path: URL | string, encoding: "utf8"): string;
}
