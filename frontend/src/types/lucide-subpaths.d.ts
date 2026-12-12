declare module "lucide/dist/esm/createElement.js" {
  export type SVGProps = Record<string, string | number>;
  export type IconNode = [tag: string, attrs: SVGProps][];
  export default function createElement(
    iconNode: IconNode,
    customAttrs?: SVGProps
  ): SVGElement;
}

declare module "lucide/dist/esm/icons/*.js" {
  import type { IconNode } from "lucide/dist/esm/createElement.js";
  const icon: IconNode;
  export default icon;
}
