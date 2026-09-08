// grapesjs-preset-webpage ships no type definitions. It's the webpage block
// preset for GrapesJS, consumed as a standard GrapesJS plugin.
declare module "grapesjs-preset-webpage" {
  import type { Plugin } from "grapesjs";
  const plugin: Plugin;
  export default plugin;
}
