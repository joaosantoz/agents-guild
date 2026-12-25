import { isBuiltin } from "node:module";
import { posix } from "node:path";
import ts from "typescript";
import { parse } from "vue/compiler-sfc";

export type Rules = {
  readonly modules: ReadonlySet<string>;
  readonly arrows: ReadonlySet<string>;
  readonly packages: ReadonlyMap<string, string>;
};

const onlyScripts = /\.(?:ts|vue)$/;
const anyScript = /\.(?:vue|[cm]?[jt]sx?)$/;
const outsideServer = ["web", "contract", "development"];
const withoutBuiltins = ["contract", "web", "core", "core/ports"];

export function rulesFrom(architecture: string): Rules {
  const diagram = architecture.split("```mermaid").find((block) => block.includes("core/ports: what the core needs"))?.split("```")[0] ?? "";
  const nodes = [...diagram.matchAll(/(\w+)\["([^":]+)/g)];
  const names = new Map(nodes.map(([, id = "", name = ""]) => [id, name]));
  const plain = diagram.replaceAll(/\["[^"]*"\]/g, "");
  const arrows = [...plain.matchAll(/(\w+) -\.?->(?:\|\w+\|)? (\w+)/g)].map(([, from = "", to = ""]) => `${names.get(from)} -> ${names.get(to)}`);
  const packages = [...architecture.matchAll(/^\| `([^`]+)` \| `([^`]+)` \|/gm)].map(([, name = "", place = ""]) => [name, place] as const);
  return { modules: new Set(names.values()), arrows: new Set(arrows), packages: new Map(packages) };
}

const placeOf = (module: string) => (outsideServer.includes(module) ? `${module}/` : `server/${module}/`);

export function moduleOf(path: string, { modules }: Rules): string | null {
  if (path === "server/main.ts" || path === "server/import.ts" || path === "server/configuration.ts") return "main";
  const name = [...modules].filter((module) => path.startsWith(placeOf(module))).toSorted((first, second) => second.length - first.length)[0];
  return name ?? null;
}

function scriptsOf(path: string, text: string): readonly string[] {
  if (!path.endsWith(".vue")) return [text];
  const { script, scriptSetup } = parse(text).descriptor;
  const sources = [script, scriptSetup].flatMap((block) => (block?.src ? [`import ${JSON.stringify(block.src)};`] : []));
  return [script?.content ?? "", scriptSetup?.content ?? "", ...sources];
}

function targetOf(node: ts.Node): ts.Node | undefined {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return node.moduleSpecifier;
  if (ts.isImportTypeNode(node)) return ts.isLiteralTypeNode(node.argument) ? node.argument.literal : node.argument;
  if (ts.isCallExpression(node) && node.expression.getText().startsWith("import.meta.glob")) return node;
  if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText() === "require")) return node.arguments[0] ?? node;
  return undefined;
}

function importsOf(path: string, text: string): readonly (string | null)[] {
  const visit = (node: ts.Node): readonly (string | null)[] => {
    const target = targetOf(node);
    const own = target ? [ts.isStringLiteralLike(target) ? target.text : null] : [];
    const inside: (string | null)[] = [];
    ts.forEachChild(node, (child) => void inside.push(...visit(child)));
    return [...own, ...inside];
  };
  return scriptsOf(path, text).flatMap((script) => visit(ts.createSourceFile(path, script, ts.ScriptTarget.Latest, true)));
}

const packageOf = (target: string) => target.split("/").slice(0, target.startsWith("@") ? 2 : 1).join("/");

function problemWith(path: string, target: string | null, rules: Rules): string | null {
  const from = moduleOf(path, rules);
  if (target === null) return "imports a name that is only known when it runs";
  if (target.startsWith(".")) {
    const to = moduleOf(posix.join(posix.dirname(path), target), rules);
    return from === to || rules.arrows.has(`${from} -> ${to}`) ? null : `${from} can't import ${to ?? target}`;
  }
  if (isBuiltin(target)) return from !== null && withoutBuiltins.includes(from) ? `${from} can't import ${target}` : null;
  const place = rules.packages.get(packageOf(target));
  return place !== undefined && path.startsWith(`${place}/`) ? null : `${from} can't import the package ${target}`;
}

export function problemsIn(files: ReadonlyMap<string, string>, rules: Rules): readonly string[] {
  return [...files].filter(([path]) => anyScript.test(path)).flatMap(([path, text]) => {
    if (!onlyScripts.test(path)) return [`${path} must end in .ts or .vue`];
    if (moduleOf(path, rules) === null) return [`${path} is in no module of the architecture`];
    return importsOf(path, text).flatMap((target) => problemWith(path, target, rules) ?? []).map((problem) => `${path}: ${problem}`);
  });
}
