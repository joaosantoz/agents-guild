export type ShownQuote = { readonly author: { readonly kind: "user" | "app"; readonly name: null } | { readonly kind: "bot"; readonly name: string }; readonly start: string };
