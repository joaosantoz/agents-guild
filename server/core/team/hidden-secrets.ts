// A help for a picture of the screen or a copy of a line. It knows only common forms, so a secret in another form still appears.
const hidden = "•••";

const names = String.raw`(?:token|secret|password|passwd|api[_-]?key|authorization)[\w.-]{0,60}`;
// A value without quotes goes up to a space or to what ends a command or a field of an address. It can have quotes or a space after a backslash in its middle.
const bare = String.raw`(?:\\[^"]|"[^"\s]*"|'[^'\s]*'|[^\s"'\\&;|])`;
const quoted = String.raw`(?:\\"[^"]*"?|"(?:\\.|[^"\\])*"?|'[^']*'?)`;
const value = String.raw`(?:${quoted}(?:\w${bare}*)?|${bare}+)`;

// The value of "Authorization" can have the kind and the secret, in two words.
const authorization = /(authorization\\?["']?\s{0,9}[:=]\s{0,9})(?:\\?["'])?[^"'\\]+/gi;
const named = new RegExp(String.raw`(${names}\\?["']?\s{0,9}[:=]\s{0,9})${value}`, "gi");
// In a command, a space also separates the option from its value.
const option = new RegExp(String.raw`((?<!\S)--?[\w-]{0,60}?${names}\s{1,9})(?!-)${value}`, "gi");
const bearer = /(\bbearer\s{1,9})[^\s"'\\]+/gi;
const inAddress = /(\/\/[^\s/@:"']{0,200}:)[^\s/@"']{1,500}(?=@)/g;
const key = /(?<![A-Za-z0-9])(?:sk-|ghp_|github_pat_|xox[a-z]-|AKIA)[\w-]{12,}/g;

export function withoutSecrets(line: string): string {
  return line
    .replaceAll(authorization, `$1${hidden}`)
    .replaceAll(named, `$1${hidden}`)
    .replaceAll(option, `$1${hidden}`)
    .replaceAll(bearer, `$1${hidden}`)
    .replaceAll(inAddress, `$1${hidden}`)
    .replaceAll(key, hidden);
}
