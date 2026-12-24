const names: Readonly<Record<string, string>> = { "\r": " Enter ", "\u001b": " Esc ", "\u0003": " Ctrl+C " };

const control = /(\p{Cc}(?:\[[\d;?]*[~A-Za-z]|O[A-Z])?)/u;

export function readableKeys(keys: string): string {
  return keys
    .split(control)
    .map((part, index) => (index % 2 === 0 ? part : (names[part] ?? " [key] ")))
    .join("")
    .replaceAll(/ +/g, " ")
    .trim();
}
