export type QuotedAuthor = { readonly kind: "user" | "app" } | { readonly kind: "bot"; readonly name: string; readonly isRemoved: boolean };

export type Quote = { readonly author: QuotedAuthor; readonly text: string };

export type ShownQuote = { readonly message: number; readonly author: { readonly kind: "user" | "app"; readonly name: null } | { readonly kind: "bot"; readonly name: string }; readonly start: string };

export type QuoteRules = { readonly quotePartOf: (quote: Quote, message: string) => string };
