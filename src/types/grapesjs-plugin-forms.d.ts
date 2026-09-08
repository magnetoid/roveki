// grapesjs-plugin-forms ships no type definitions. It adds form/input/select/
// checkbox/button components + blocks to GrapesJS, consumed as a standard plugin.
declare module "grapesjs-plugin-forms" {
  import type { Plugin } from "grapesjs";
  const plugin: Plugin;
  export default plugin;
}
