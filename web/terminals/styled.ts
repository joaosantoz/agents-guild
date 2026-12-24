type Page = {
  readonly querySelector: (selector: string) => unknown;
  readonly createElement: (name: string) => object;
};

export function documentWithStyleNonce<Styled extends Page>(page: Styled): Styled {
  const meta = page.querySelector('meta[name="style-nonce"]') as { readonly content?: string } | null;
  const createElement = (name: string) => {
    const element = page.createElement(name);
    return name === "style" ? Object.assign(element, { nonce: meta?.content ?? "" }) : element;
  };
  return new Proxy(page, {
    get: (target, key) => {
      if (key === "createElement") return createElement;
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
