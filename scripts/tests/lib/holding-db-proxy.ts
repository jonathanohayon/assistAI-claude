// A proxy in front of a throwaway Postgres (127.0.0.1) that can hold one
// connection from a given statement on: nothing passes any more, either way,
// until `release`, not even that one side closed. It can also cut a connection
// there, or refuse the new ones.
import { connect, createServer, type AddressInfo, type Socket } from "node:net";

/** `counted`: the connections that send this text are counted. */
export async function holdingProxy(port: number, counted?: string) {
  let hold: { text: string; side: "statement" | "answer" | "cut" | "reset" | "follow"; held: () => void } | null = null;
  const releases: (() => void)[] = [];
  let connections = 0;
  let refusing: boolean | "silently" | "once open" = false;
  let refused = 0;
  let followed: Socket | undefined;
  const server = createServer((client) => {
    const thenSilent = refusing === "once open";
    if (thenSilent) refused++;
    else if (refusing) {
      refused++;
      client.on("error", () => {});
      if (refusing === "silently") return;
      client.once("data", () => {
        const fields = Buffer.from("SFATAL\0VFATAL\0C57P03\0Mrefused\0\0");
        const head = Buffer.from("E\0\0\0\0");
        head.writeInt32BE(fields.length + 4, 1);
        client.end(Buffer.concat([head, fields]));
      });
      return;
    }
    const up = connect(port, "127.0.0.1");
    let held = false;
    let counts = false;
    let kept: [Socket, Buffer][] = [];
    const pass = (to: Socket, chunk: Buffer) => (held ? kept.push([to, chunk]) : to.write(chunk));
    client.on("data", (chunk) => {
      if (counted && !counts && chunk.includes(counted)) {
        counts = true;
        connections++;
      }
      const hit = hold && !held && chunk.includes(hold.text) ? hold : null;
      if (!hit) return pass(up, chunk);
      hold = null;
      if (hit.side === "cut" || hit.side === "reset") {
        if (hit.side === "cut") client.end();
        else client.resetAndDestroy();
        return hit.held();
      }
      if (hit.side === "follow") {
        followed = client;
        hit.held();
        return pass(up, chunk);
      }
      if (hit.side === "answer") up.write(chunk);
      held = true;
      if (hit.side === "statement") kept.push([up, chunk]);
      releases.push(() => {
        held = false;
        for (const [to, x] of kept) to.write(x);
        kept = [];
        if (client.destroyed) up.end();
      });
      hit.held();
    });
    up.on("data", (chunk) => {
      pass(client, chunk);
      // Ready for its first query: nothing passes from there.
      if (thenSilent && chunk.includes("Z\0\0\0\x05")) held = true;
    });
    client.on("error", () => held || up.destroy());
    client.on("close", () => {
      if (counts) connections--;
      if (!held || thenSilent) up.destroy();
    });
    // Held, the client is not told that the database closed.
    up.on("error", () => {});
    up.on("close", () => held || client.destroy());
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    port: (server.address() as AddressInfo).port,
    /** The next connection to send `text` is held from there: before the statement leaves, or once it left; or it is closed there, or only followed. */
    hold: (text: string, side: "statement" | "answer" | "cut" | "reset" | "follow" = "statement") => new Promise<void>((held) => (hold = { text, side, held })),
    /** Those counted that are open on the client's side. */
    connections: () => connections,
    /** Closes the one followed, whatever it is doing. */
    cut: (side: "cut" | "reset") => void (side === "cut" ? followed?.end() : followed?.resetAndDestroy()),
    /** From now on, new connections are refused, or never answered: from the start, or once open. */
    refuse: (on: typeof refusing) => void (refusing = on),
    /** How many were. */
    refused: () => refused,
    release: () => releases.splice(0).forEach((go) => go()),
    /** Those held now stay so for good. */
    lose: () => void releases.splice(0),
  };
}
