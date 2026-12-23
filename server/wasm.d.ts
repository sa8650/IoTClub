declare module "*.wasm" {
  const module: WebAssembly.Module;
  export default module;
}
declare module "argon2id/lib/setup.js" {
  const setup: (simd: unknown, noSimd: unknown) => Promise<unknown>;
  export default setup;
}
