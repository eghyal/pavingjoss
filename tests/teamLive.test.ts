import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import cookieParser from "cookie-parser";
import express from "express";
import jwt from "jsonwebtoken";
import { io as connectSocket, type Socket } from "socket.io-client";

function event(socket: Socket, name: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const listener = (payload: unknown) => {
      clearTimeout(timeout);
      resolve(payload);
    };
    const timeout = setTimeout(() => {
      socket.off(name, listener);
      reject(new Error(`Timed out waiting for ${name}`));
    }, 3000);
    socket.once(name, listener);
  });
}

test("ERP HTTP and Socket.IO support private call delivery, scoped signaling, and rejoin", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "pavingjoss-live-"));
  process.env.DB_DIR = dir;
  process.env.DB_PATH = join(dir, "erp.db");
  process.env.NODE_ENV = "production";
  process.env.APP_URL = "https://pavingjoss.onrender.com";
  process.env.TURN_URLS = "turn:relay.example.test:3478,turns:relay.example.test:443?transport=tcp";
  process.env.TURN_SHARED_SECRET = "turn-test-only-value-at-least-32-characters";
  process.env.FCM_PROJECT_ID = "pavingjoss-push-test";
  process.env.FCM_SERVICE_ACCOUNT_JSON = "{}";
  const { default: db, initDb } = await import("../src/db/database.ts");
  const { JWT_SECRET, populateUserSession } = await import("../src/middleware/auth.ts");
  const { attachSocketServer, apiGatewayAuthMiddleware } = await import("../src/middleware/serverBootstrap.ts");
  const { createStrictCorsMiddleware, csrfOriginGuardMiddleware, isOriginAllowed } = await import("../src/middleware/securityHardening.ts");
  const { teamRouter } = await import("../src/routes/teamRoutes.ts");
  const { mobileRouter } = await import("../src/routes/mobileRoutes.ts");
  initDb();
  const { chatRouter } = await import("../src/routes/chatRoutes.ts");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM users").pluck().get(), 0);

  for (const name of ["alice", "bob", "casey"]) {
    db.prepare("INSERT INTO users (id, username, password, role, name, status) VALUES (?, ?, 'unused', 'HR', ?, 'APPROVED')")
      .run(name, name, name);
  }
  db.prepare("INSERT INTO chat_threads (id, name, is_group) VALUES ('dm-ab', 'Fixture DM', 0)").run();
  for (const name of ["alice", "bob"]) {
    db.prepare("INSERT INTO chat_participants (thread_id, username) VALUES ('dm-ab', ?)").run(name);
  }
  db.prepare(`
    INSERT INTO team_meetings (id, room_code, title, host_username, start_time, end_time, lobby_enabled)
    VALUES ('meeting-b', 'OTHER-ROOM', 'Other Room', 'casey', ?, ?, 0)
  `).run(new Date().toISOString(), new Date(Date.now() + 60000).toISOString());

  const app = express();
  app.use(createStrictCorsMiddleware(), express.json(), cookieParser(),
    populateUserSession, csrfOriginGuardMiddleware, apiGatewayAuthMiddleware, teamRouter, mobileRouter, chatRouter);
  const server = createServer(app);
  const io = attachSocketServer(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const clients: Socket[] = [];
  t.after(async () => {
    for (const socket of clients) socket.disconnect();
    await io.close();
    db.close();
    await rm(dir, { recursive: true, force: true });
  });
  const token = (id: string, role = "HR") =>
    jwt.sign({ id, username: id, role, name: id }, JWT_SECRET, { expiresIn: "5m" });

  function socketClient(header: Record<string, string>, auth?: { token: string }) {
    const socket = connectSocket(base, {
      transports: ["websocket"], forceNew: true, reconnection: false, autoConnect: false,
      extraHeaders: header, auth,
    });
    clients.push(socket);
    return socket;
  }

  async function client(id: string, web = false) {
    const socket = web
      ? socketClient({ Origin: process.env.APP_URL!, Cookie: `auth_token=${token(id)}` })
      : socketClient({}, { token: token(id) });
    const connected = event(socket, "connect");
    socket.connect();
    await connected;
    return socket;
  }

  async function request(id: string, path: string, body?: object, web = false, method?: string) {
    const result = await fetch(base + path, {
      method: method ?? (body ? "POST" : "GET"),
      headers: web ? { Origin: process.env.APP_URL!, Cookie: `auth_token=${token(id)}`, "Content-Type": "application/json" } : { Authorization: `Bearer ${token(id)}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: result.status, headers: result.headers, json: await result.json() };
  }

  await t.test("only configured browser origins and staff sessions can connect", async () => {
    assert.equal(isOriginAllowed("https://pavingjoss.onrender.com"), true);
    assert.equal(isOriginAllowed("https://other.run.app", "other.run.app"), false);
    const invalidOrigin = socketClient({ Origin: "https://unlisted.example.test" }, { token: token("alice") });
    const badOrigin = event(invalidOrigin, "connect_error");
    invalidOrigin.connect();
    await badOrigin;
    const customer = socketClient({}, { token: token("alice", "SHOP_CUSTOMER") });
    const customerRejected = event(customer, "connect_error");
    customer.connect();
    await customerRejected;
  });

  await t.test("TURN credentials expire and push revocation is scoped to the device owner", async () => {
    const ice = await request("alice", "/api/team/ice");
    assert.equal(ice.status, 200);
    assert.match(ice.headers.get("cache-control") || "", /no-store/);
    assert.equal(ice.json.relayAvailable, true);
    assert.match(ice.json.iceServers.at(-1).username, /^\d+:alice$/);
    assert.equal(JSON.stringify(ice.json).includes(process.env.TURN_SHARED_SECRET!), false);
    assert.equal((await request("alice", "/api/mobile/push/status")).json.enabled, true);
    const device = { token: "device-fixture-aaaaaaaaaa", platform: "android" };
    assert.equal((await request("alice", "/api/mobile/push/device", device)).status, 200);
    await request("bob", "/api/mobile/push/device/revoke", device);
    assert.equal((db.prepare("SELECT user_id FROM mobile_push_devices WHERE token = ?").get(device.token) as any).user_id, "alice");
    await request("alice", "/api/mobile/push/device/revoke", device);
    assert.equal(db.prepare("SELECT 1 FROM mobile_push_devices WHERE token = ?").get(device.token), undefined);
  });

  if (process.env.TEAM_FLUTTER_TEST === "1") {
    await t.test("ERP Mobile SocketService live clients and web session", async (sub) => {
      const browser = await client("casey", true);
      sub.after(() => { browser.disconnect(); });
      const joined = event(browser, "team:room:joined");
      browser.emit("team:room:join", { roomCode: "OTHER-ROOM" });
      await joined;
      browser.on("team:call:chat", (msg) => {
        if (msg.senderUsername === "bob" && msg.content === "From Flutter") {
          browser.emit("team:call:chat", { roomCode: "OTHER-ROOM", content: "From web" });
        }
      });
      const { spawn } = await import("node:child_process");
      const child = spawn("flutter", ["test", "--no-pub", "-r", "expanded", "tool/team_socket_live_test.dart"], {
        cwd: join(process.cwd(), "../MOBILE-APP"),
        stdio: "inherit",
        timeout: 90000,
        env: { ...process.env, TEAM_TEST_ORIGIN: base, TEAM_TEST_ALICE: token("alice"), TEAM_TEST_BOB: token("bob") },
      });
      assert.equal((await once(child, "close"))[0], 0);
    });
  }

  for (const [hostWeb, guestWeb] of [[true,true], [true,false], [false,true], [false,false]]) {
    const pair = [hostWeb, guestWeb].map(web => web ? "web" : "mobile").join(" → ");
    await t.test(`${pair}: messages, read receipts, scheduled room, moderation and termination`, async (sub) => {
      const host = await client("alice", hostWeb);
      const guest = await client("bob", guestWeb);
      const outsider = await client("casey");
      sub.after(() => { host.disconnect(); guest.disconnect(); outsider.disconnect(); });
      const threadId = "dm-ab";
      const path = "/api/chat/threads/dm-ab/messages";
      assert.equal((await request("casey", path)).status, 403);
      assert.equal((await request("casey", path, { content: "blocked" })).status, 403);
      assert.equal((await request("alice", path, { content: " " }, hostWeb)).status, 400);
      const typing = event(guest, "team:chat:typing");
      outsider.emit("team:chat:typing", { threadId, isTyping: true });
      const refresh = event(guest, "team:chat:refresh");
      const sent = await request("alice", path, { content: pair }, hostWeb);
      assert.equal(sent.status, 200, JSON.stringify(sent.json));
      assert.equal((await refresh).threadId, threadId);
      host.emit("team:chat:typing", { threadId, isTyping: true });
      assert.equal((await typing).username, "alice");
      const last = (await request("bob", path, undefined, guestWeb)).json.at(-1);
      assert.equal(last.id, sent.json.id);
      assert.equal(last.content, pair);
      const receipt = event(host, "team:chat:refresh");
      assert.equal((await request("bob", "/api/chat/threads/dm-ab/read", {}, guestWeb)).status, 200);
      await receipt;
      assert.ok(JSON.parse((await request("alice", path, undefined, hostWeb)).json.at(-1).read_by).includes("bob"));
      const plan = { title: pair, threadId, lobbyEnabled: true, participants: ["bob"], meetingType: "SCHEDULED" };
      assert.equal((await request("casey", "/api/team/meetings", plan)).status, 403);
      const invite = event(guest, "team:notification");
      const card = event(guest, "team:chat:refresh");
      const created = await request("alice", "/api/team/meetings", plan, hostWeb);
      assert.equal(created.status, 200, JSON.stringify(created.json));
      const { room_code: roomCode, id } = created.json.meeting;
      assert.equal((await invite).roomCode, roomCode);
      assert.equal((await card).threadId, threadId);
      const url = "/api/team/meetings/" + id;
      assert.equal((await request("bob", url + "/rsvp", { status: "ACCEPTED" }, guestWeb, "PATCH")).status, 200);
      const joined = event(host, "team:room:joined");
      host.emit("team:room:join", { roomCode });
      await joined;
      const waiting = event(guest, "team:room:waiting");
      guest.emit("team:room:join", { roomCode });
      await waiting;
      const admitted = event(guest, "team:room:joined");
      host.emit("team:room:admit", { roomCode, targetSocketId: guest.id });
      assert.equal((await admitted).existingPeers[0].socketId, host.id);
      guest.emit("team:room:leave", { roomCode: "OTHER-ROOM" });
      for (const [source, target, type] of [[guest, host, "offer"], [host, guest, "answer"]] as const) {
        const relay = event(target, "team:webrtc:" + type);
        source.emit("team:webrtc:" + type, { roomCode, targetSocketId: target.id, sdp: { type, sdp: "v=0" } });
        assert.equal((await relay).fromSocketId, source.id);
        const ice = event(target, "team:webrtc:ice");
        source.emit("team:webrtc:ice", { roomCode, targetSocketId: target.id, candidate: { candidate: "candidate:fixture" } });
        assert.equal((await ice).fromSocketId, source.id);
      }
      const state = event(host, "team:room:state");
      guest.emit("team:media:state", { roomCode, handRaised: true, videoEnabled: false });
      assert.equal((await state).peers.find((p: any) => p.socketId === guest.id).handRaised, true);
      const chat = event(host, "team:call:chat");
      const mirrored = event(host, "team:chat:refresh");
      guest.emit("team:call:chat", { roomCode, content: "reply " + pair });
      const reply = await chat;
      assert.equal((await mirrored).threadId, threadId);
      assert.equal((await request("alice", path, undefined, hostWeb)).json.at(-1).id, reply.id);
      const mute = event(guest, "team:mod:force-mute");
      host.emit("team:mod:action", { roomCode, action: "MUTE_USER", targetSocketId: guest.id });
      assert.equal((await mute).roomCode, roomCode);
      const kicked = event(guest, "team:room:kicked");
      host.emit("team:mod:action", { roomCode, action: "KICK_PEER", targetSocketId: guest.id });
      await kicked;
      const denied = event(guest, "team:room:error");
      guest.emit("team:room:join", { roomCode });
      await denied;
      const ended = event(host, "team:room:ended");
      assert.equal((await request("bob", url + "/end", {}, guestWeb)).status, 403);
      const closed = hostWeb ? await request("alice", url + "/end", {}, hostWeb)
        : await request("alice", url, { status: "CANCELLED" }, hostWeb, "PATCH");
      assert.equal(closed.status, 200);
      assert.equal(closed.json.meeting.status, hostWeb ? "ENDED" : "CANCELLED");
      assert.equal((await ended).roomCode, roomCode);
    });

    await t.test(`${pair}: voice, video, early hangup and reconnect`, async (sub) => {
      const alice = await client("alice", hostWeb);
      let bob = await client("bob", guestWeb);
      const casey = await client("casey", true);
      sub.after(() => { alice.disconnect(); bob.disconnect(); casey.disconnect(); });
      const incoming = event(bob, "team:call:incoming");
      await request("alice", "/api/team/calls/direct", {
        threadId: "dm-ab", targetUsername: "bob", mode: "DIRECT_CALL",
      }, hostWeb);
      const ringing = await incoming;
      const cancelled = event(bob, "team:call:ended");
      alice.emit("team:call:end", { callId: ringing.callId });
      assert.equal((await cancelled).outcome, "CANCELLED");
      const otherJoined = event(casey, "team:room:joined");
      casey.emit("team:room:join", { roomCode: "OTHER-ROOM" });
      await otherJoined;

      for (const mode of ["DIRECT_CALL", "DIRECT_VIDEO"]) {
        const rings = event(bob, "team:call:incoming");
        const started = await request("alice", "/api/team/calls/direct", {
          threadId: "dm-ab", targetUsername: "bob", mode,
        }, hostWeb);
        assert.equal(started.status, 200);
        const { callId, roomCode } = await rings;
        assert.equal((await request("casey", `/api/team/calls/${callId}/incoming`)).status, 404);
        assert.equal((await request("bob", `/api/team/calls/${callId}/incoming`)).json.mode, mode);
        const outsidersRejected = event(casey, "team:room:error");
        casey.emit("team:room:join", { roomCode });
        await outsidersRejected;

        const notYetAccepted = event(bob, "team:room:error");
        bob.emit("team:room:join", { roomCode });
        await notYetAccepted;
        assert.equal((await request("bob", `/api/team/calls/${callId}/respond`, { action: "accept" }, guestWeb)).status, 200);
        for (const socket of [alice, bob]) {
          const joined = event(socket, "team:room:joined");
          socket.emit("team:room:join", { roomCode, videoEnabled: mode === "DIRECT_VIDEO" });
          await joined;
        }

        let relayOutside = false;
        casey.once("team:webrtc:offer", () => { relayOutside = true; });
        const sdp = { type: "offer", sdp: "v=0\r\ns=fixture\r\n" };
        alice.emit("team:webrtc:offer", { roomCode, targetSocketId: casey.id, sdp });
        const relayed = event(bob, "team:webrtc:offer");
        alice.emit("team:webrtc:offer", { roomCode, targetSocketId: bob.id, sdp });
        assert.equal((await relayed).fromSocketId, alice.id);
        await delay(60);
        assert.equal(relayOutside, false);
        casey.removeAllListeners("team:webrtc:offer");

        const left = event(alice, "team:peer:left");
        bob.disconnect();
        await left;
        bob = await client("bob", guestWeb);
        const joinedAgain = event(bob, "team:room:joined");
        bob.emit("team:room:join", { roomCode });
        await joinedAgain;
        assert.equal(db.prepare("SELECT left_at FROM meeting_participants WHERE meeting_id = ? AND username = 'bob'").pluck().get(callId), null);
        const ice = event(alice, "team:webrtc:ice");
        bob.emit("team:webrtc:ice", {
          roomCode, targetSocketId: alice.id,
          candidate: { candidate: "candidate:fixture", sdpMid: "0", sdpMLineIndex: 0 },
        });
        assert.equal((await ice).fromSocketId, bob.id);
        const ended = event(alice, "team:call:ended");
        if (mode === "DIRECT_VIDEO") bob.emit("team:room:leave", { roomCode });
        else await request("alice", `/api/team/calls/${callId}/respond`, { action: "end" }, hostWeb);
        assert.equal((await ended).callId, callId);
      }
    });
  }
});
