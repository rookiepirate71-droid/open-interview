import { net, session } from "electron";

/**
 * Fetch through Chromium's network stack so external provider calls follow the
 * operating system's proxy settings (including PAC and authenticated proxies,
 * which Chromium resolves). Local loopback calls keep using Node fetch.
 *
 * `net.fetch` does not expose the `login` event, so an authenticated proxy
 * would answer 407 and stop. `net.request` does expose it, so this wrapper
 * answers a proxy challenge from the configured credentials and turns the
 * result back into a standard Response.
 */

export type ProxyCredentials = {
  username: string;
  password: string;
};

/** Credentials come from the environment so they never enter a profile file. */
export function proxyCredentialsFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): ProxyCredentials | undefined {
  const username = env.OPEN_CHAKRA_PROXY_USER;
  const password = env.OPEN_CHAKRA_PROXY_PASS;
  return username && password ? { username, password } : undefined;
}

type RequestLike = {
  setHeader(name: string, value: string): void;
  write(chunk: string | Buffer): void;
  end(): void;
  abort(): void;
  on(event: "login", listener: (authInfo: { isProxy: boolean }, callback: (username?: string, password?: string) => void) => void): void;
  on(event: "response", listener: (response: ResponseLike) => void): void;
  on(event: "error", listener: (error: Error) => void): void;
};

type ResponseLike = {
  statusCode: number;
  headers: Record<string, string[]>;
  on(event: "data", listener: (chunk: Buffer) => void): void;
  on(event: "end", listener: () => void): void;
  on(event: "error", listener: (error: Error) => void): void;
};

type NetRequest = (options: {
  url: string;
  method: string;
  session: Electron.Session;
}) => RequestLike;

export function createSystemProxyFetch({
  credentials = proxyCredentialsFromEnv(),
  request = net.request as unknown as NetRequest,
  defaultSession = session.defaultSession,
}: {
  credentials?: ProxyCredentials;
  request?: NetRequest;
  defaultSession?: Electron.Session;
} = {}): typeof fetch {
  return (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const requestUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const method = (init.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const headers = new Headers(
      init.headers ?? (input instanceof Request ? input.headers : undefined),
    );

    const body = init.body;
    let bodyBytes: string | Buffer | undefined;
    if (body !== undefined && body !== null) {
      if (typeof body === "string") {
        bodyBytes = body;
      } else if (body instanceof URLSearchParams) {
        bodyBytes = body.toString();
      } else if (body instanceof Uint8Array) {
        bodyBytes = Buffer.from(body);
      } else if (body instanceof ArrayBuffer) {
        bodyBytes = Buffer.from(body);
      } else if (body instanceof FormData) {
        // Let the standard encoder choose the multipart boundary and build the
        // body once, so streaming the request never needs a FormData-aware
        // network stack. Without this, multipart speech uploads fail locally
        // before they reach the provider.
        const encoded = new Response(body);
        bodyBytes = Buffer.from(await encoded.arrayBuffer());
        const contentType = encoded.headers.get("content-type");
        if (contentType) {
          headers.set("content-type", contentType);
        }
      } else {
        throw new Error(
          "systemProxyFetch supports text, byte, and FormData request bodies only",
        );
      }
    }

    return new Promise<Response>((resolve, reject) => {
      const client = request({
        url: requestUrl,
        method,
        session: defaultSession,
      });

      for (const [name, value] of headers) {
        client.setHeader(name, value);
      }

      // A proxy challenge is the only auth this wrapper answers. Origin auth
      // belongs to the provider key and is already an Authorization header.
      client.on("login", (authInfo, callback) => {
        if (authInfo.isProxy && credentials) {
          callback(credentials.username, credentials.password);
          return;
        }
        callback();
      });

      client.on("response", (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
        response.on("error", reject);
        response.on("end", () => {
          const responseHeaders = new Headers();
          for (const [name, values] of Object.entries(response.headers)) {
            for (const value of values) {
              responseHeaders.append(name, value);
            }
          }
          resolve(
            new Response(Buffer.concat(chunks), {
              status: response.statusCode,
              headers: responseHeaders,
            }),
          );
        });
      });

      client.on("error", reject);

      const signal = init.signal;
      if (signal) {
        if (signal.aborted) {
          client.abort();
          reject(signal.reason ?? new Error("The request was aborted"));
          return;
        }
        signal.addEventListener(
          "abort",
          () => {
            client.abort();
            reject(signal.reason ?? new Error("The request was aborted"));
          },
          { once: true },
        );
      }

      if (bodyBytes !== undefined) {
        client.write(bodyBytes);
      }
      client.end();
    });
  }) as typeof fetch;
}

let cachedSystemProxyFetch: typeof fetch | undefined;

/**
 * The app's system-proxy fetch. It is created on first use, so importing this
 * module in a unit test does not touch Electron.
 */
export const systemProxyFetch: typeof fetch = (input, init) => {
  cachedSystemProxyFetch ??= createSystemProxyFetch();
  return cachedSystemProxyFetch(input, init);
};
