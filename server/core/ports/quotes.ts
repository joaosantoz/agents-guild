export type QuotedAuthor = { readonly kind: "user" | "app" } | { readonly kind: "bot"; readonly name: string; readonly isRemoved: boolean };

export type Quote = { readonly author: QuotedAuthor; readonly text: string; readonly images?: number; readonly files?: number };

export type ShownQuote = { readonly message: number; readonly author: { readonly kind: "user" | "app"; readonly name: null } | { readonly kind: "bot"; readonly name: string }; readonly start: string; readonly images?: number; readonly files?: number };

export type QuoteRules = { readonly quotePartOf: (quote: Quote, message: string, images?: string) => string };
