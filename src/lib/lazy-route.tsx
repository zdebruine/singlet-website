import { lazy, type ComponentType } from "react";

export type RouteComponent = ComponentType & {
  /** Load the page's code now. After it resolves the route renders without suspending. */
  preload: () => Promise<void>;
};

/**
 * A route whose code is fetched when it is first shown, so the home page does not ship every other page.
 * `preload()` is called before a prerendered page is rendered on the server or taken over in the browser.
 */
export function lazyRoute(loader: () => Promise<{ default: ComponentType }>): RouteComponent {
  let Loaded: ComponentType | null = null;
  const Lazy = lazy(async () => {
    const m = await loader();
    Loaded = m.default;
    return m;
  });
  const Route = () => (Loaded ? <Loaded /> : <Lazy />);
  return Object.assign(Route, {
    preload: async () => {
      Loaded = (await loader()).default;
    },
  });
}
