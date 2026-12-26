import type { WebSocket } from "ws";

export type Parameters = Readonly<Record<string, string>>;

export type Answer = {
  readonly status: number;
  readonly body?: unknown;
  readonly type?: string;
  readonly headers?: Readonly<Record<string, string>>;
};

export type Route = {
  readonly method: "GET" | "POST";
  readonly pattern: string;
  // The body goes to the route as a Buffer. Without this it is JSON.
  readonly bytes?: { readonly longest: number; readonly tooLarge: Answer };
  readonly answer: (request: { readonly parameters: Parameters; readonly query: URLSearchParams; readonly body: unknown }) => Answer | Promise<Answer>;
};

export type SocketRoute = {
  readonly pattern: string;
  readonly accept: (socket: WebSocket, parameters: Parameters) => void | Promise<void>;
};

export const sessionRoute: Route = { method: "GET", pattern: "/api/session", answer: () => ({ status: 204 }) };

function decoded(text: string): string | null {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
}

export function parametersOf(pattern: string, path: string): Parameters | null {
  const names = pattern.split("/");
  const values = path.split("/").map(decoded);
  const matches = names.length === values.length && names.every((name, index) => (name.startsWith(":") ? Boolean(values[index]) : name === values[index]));
  if (!matches) return null;
  return Object.fromEntries(names.flatMap((name, index) => (name.startsWith(":") ? [[name.slice(1), values[index] ?? ""]] : [])));
}

export function findRoutes<Found extends { readonly pattern: string }>(routes: readonly Found[], path: string): readonly { readonly route: Found; readonly parameters: Parameters }[] {
  return routes.flatMap((route) => {
    const parameters = parametersOf(route.pattern, path);
    return parameters ? [{ route, parameters }] : [];
  });
}
