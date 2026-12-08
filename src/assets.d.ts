declare module "*.svg" {
  const src: string;
  export default src;
}

/** 构建期注入的版本号（vite define）。唯一来源是 package.json 的 version，不要在别处写死。 */
declare const __APP_VERSION__: string;
