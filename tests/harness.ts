import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";
import { openDatabase } from "../scripts/storage.ts";
import { createHandler } from "../server/http.ts";
import { seed } from "../server/store.ts";
import type { Profile } from "../domain/policy.ts";

// Fields inspected by the contract tests across success and problem responses.
type TestBody = {
  candidates: { id: string }[];
  id: string;
  applicationId: string;
  code: string;
  reasons: unknown[];
  message: string;
  reservation: NonNullable<Profile["reservation"]>;
};

export async function fixture(t: TestContext) {
  const database = await openDatabase();
  const { db } = database;
  let rendezvous: (() => Promise<void>) | undefined;
  const api = createHandler(db, {
    afterFirstRead: async () => {
      if (rendezvous) await rendezvous();
    },
  });
  const server = createServer(async (req, res) => {
    const parts = [];
    for await (const chunk of req) parts.push(chunk);
    const request = new Request("http://localhost" + req.url, {
      method: req.method,
      headers: req.headers as Record<string, string>,
      body: parts.length ? Buffer.concat(parts) : undefined,
    });
    const reply = await api(request);
    res.writeHead(reply.status, Object.fromEntries(reply.headers));
    res.end(await reply.text());
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await database.close();
  });
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/api/";
  async function request<T = TestBody>(
    path: string,
    data?: object,
    options: {
      tag?: string;
      actor?: string;
      key?: string;
      demo?: string;
      method?: string;
    } = {},
  ) {
    const url = new URL(path, base);
    if (options.demo) url.searchParams.set("demo", options.demo);
    const response = await fetch(url, {
      method: options.method ?? (data ? (options.tag ? "PUT" : "POST") : "GET"),
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": options.key ?? crypto.randomUUID(),
        ...(options.tag ? { "If-Match": JSON.stringify(options.tag) } : {}),
      },
      body: data
        ? JSON.stringify(path === "demos" ? data : { recruiterId: options.actor ?? "r1", ...data })
        : undefined,
    });
    return { status: response.status, data: (await response.json()) as T };
  }
  const profile = async (id: string, demo?: string) => {
    const r = await request<Profile>("candidates/" + id, undefined, { demo });
    if (r.status !== 200) throw new Error(JSON.stringify(r));
    return r.data;
  };
  const add = (id: string, openingId: string, key?: string) =>
    request("candidates/" + id + "/applications", { openingId }, { key });
  const present = (person: Profile, appId: string, actor = "r1") =>
    request(
      `candidates/${person.id}/applications/${appId}/present`,
      { summaryTag: person.summaryTag },
      { actor },
    );
  const withdraw = (id: string, appId: string, expectedStatus = "draft") =>
    request(`candidates/${id}/applications/${appId}/withdraw`, { expectedStatus });
  const reset = () => seed(db, "main", true);
  return {
    db,
    base,
    request,
    profile,
    add,
    present,
    withdraw,
    reset,
    setBarrier(fn?: () => Promise<void>) {
      rendezvous = fn;
    },
  };
}

// No request can write until all participants have accepted the same state.
// The deadline turns accidental serialization into a test failure.
export function barrier(participants = 2) {
  let arrivals = 0;
  let release!: () => void;
  let fail!: (e: Error) => void;
  const ready = new Promise<void>((ok, reject) => {
    release = ok;
    fail = reject;
  });
  const wait = async () => {
    arrivals++;
    if (arrivals === participants) release();
    const deadline = setTimeout(() => fail(new Error("Requests did not overlap")), 4000);
    try {
      await ready;
    } finally {
      clearTimeout(deadline);
    }
  };
  return { wait, arrivals: () => arrivals };
}
