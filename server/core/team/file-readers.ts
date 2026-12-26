import { longestText } from "../text.ts";

export type FileProblem = { readonly place: string; readonly problem: string };
export type FileProblems = { readonly add: (place: string, problem: string) => void; readonly found: () => { readonly problems: readonly FileProblem[]; readonly total: number } };

// Undefined is a value that was refused, and its problem is already in the list.
export type Reader<T> = (value: unknown, place: string, problems: FileProblems) => T | undefined;
type Read<R> = R extends Reader<infer T> ? T : never;
type Readers = Readonly<Record<string, Reader<unknown>>>;
type Missable = { readonly canBeMissing: true };
type MissableIn<Fields> = { [Name in keyof Fields]: Fields[Name] extends Missable ? Name : never }[keyof Fields];
type ReadObject<Fields extends Readers> = { readonly [Name in Exclude<keyof Fields, MissableIn<Fields>>]: Read<Fields[Name]> } & { readonly [Name in MissableIn<Fields>]?: Read<Fields[Name]> };

export const mostProblems = 20;

const plainName = /^\w{1,40}$/;
const wholeDate = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/;

export function createFileProblems(): FileProblems {
  const problems: FileProblem[] = [];
  let total = 0;
  return {
    add: (place, problem) => {
      total += 1;
      if (problems.length < mostProblems) problems.push({ place, problem });
    },
    found: () => ({ problems, total }),
  };
}

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);

export function objectOf<Fields extends Readers>(fields: Fields): Reader<ReadObject<Fields>> {
  const all = Object.entries(fields);
  return (value, place, problems) => {
    if (!isObject(value)) return void problems.add(place, "isn't an object");
    Object.keys(value).filter((name) => !Object.hasOwn(fields, name)).forEach((name) => problems.add(place, plainName.test(name) ? `has the field "${name}", which this version doesn't know` : "has a field that this version doesn't know"));
    const known = all.filter(([name, reader]) => Object.hasOwn(value, name) || !("canBeMissing" in reader));
    const read = known.map(([name, reader]) => {
      const fieldPlace = place === "" ? name : `${place}.${name}`;
      return [name, Object.hasOwn(value, name) ? reader(value[name], fieldPlace, problems) : void problems.add(fieldPlace, "is missing")] as const;
    });
    return read.some(([, field]) => field === undefined) ? undefined : (Object.fromEntries(read) as ReadObject<Fields>);
  };
}

// A field that came after the first files of the format. Without it, the object that was read doesn't have it either.
export const missable = <T>(reader: Reader<T>): Reader<T> & Missable => Object.assign((...given: Parameters<Reader<T>>) => reader(...given), { canBeMissing: true as const });

export const listOf = <T>(reader: Reader<T>): Reader<readonly T[]> => (value, place, problems) => {
  if (!Array.isArray(value)) return void problems.add(place, "isn't a list");
  const read = value.map((item: unknown, index) => reader(item, `${place}[${index}]`, problems));
  return read.filter((item) => item !== undefined);
};

export const orNull = <T>(reader: Reader<T>): Reader<T | null> => (value, place, problems) => (value === null ? null : reader(value, place, problems));

export const oneOf = <const T extends string>(values: readonly T[]): Reader<T> => (value, place, problems) => values.find((known) => known === value) ?? void problems.add(place, `isn't one of: ${values.join(", ")}`);

export const flag: Reader<boolean> = (value, place, problems) => (typeof value === "boolean" ? value : void problems.add(place, "isn't true or false"));

export const numberFrom = (least: number, most: number): Reader<number> => (value, place, problems) =>
  typeof value === "number" && Number.isInteger(value) && value >= least && value <= most ? value : void problems.add(place, `isn't a whole number from ${least} to ${most}`);

export const textWith = (problemWith: (text: string) => string | null): Reader<string> => (value, place, problems) => {
  if (typeof value !== "string") return void problems.add(place, "isn't a text");
  // No text of the format can be longer, and the rules of each one would copy it letter by letter.
  if (value.length > longestText) return void problems.add(place, `has more than ${longestText} characters`);
  const problem = value.isWellFormed() ? problemWith(value) : "has half of a character";
  return problem === null ? value : void problems.add(place, problem);
};

export const date: Reader<number> = (value, place, problems) => {
  const milliseconds = typeof value === "string" && wholeDate.test(value) ? Date.parse(value) : Number.NaN;
  // Date.parse takes February 30 as a day of March.
  const isReal = !Number.isNaN(milliseconds) && new Date(milliseconds).toISOString().slice(0, 19) === String(value).slice(0, 19);
  return isReal ? milliseconds : void problems.add(place, "isn't a date in UTC, such as 2026-01-31T09:30:00.000Z");
};
