import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import bcrypt from "bcrypt";
import cookieParser from "cookie-parser";
import express from "express";

test("mobile alignment through registered HTTP handlers with an isolated database", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "paving-contract-"));
  const provider = express();
  provider.use(express.json());
  const fixtureUser = {
    id: "google-fixture-id",
    email: "google-fixture@gmail.com",
    email_confirmed_at: "2026-12-21T00:00:00Z",
    app_metadata: { provider: "google" },
    user_metadata: { full_name: "Google Fixture" },
  };
  provider.get("/auth/v1/user", (req, res) => {
    if (req.headers.authorization !== "Bearer fixture-access") {
      return res.status(401).json({ message: "Invalid fixture session" });
    }
    res.json(fixtureUser);
  });
  provider.post("/auth/v1/token", (req, res) => {
    if (req.query.grant_type !== "id_token" || req.body.provider !== "google" ||
        req.body.id_token !== "google-fixture" || req.body.nonce !== "raw-fixture-nonce") {
      return res.status(400).json({ message: "Invalid fixture assertion" });
    }
    res.json({
      access_token: "fixture-access",
      refresh_token: "fixture-refresh",
      expires_in: 3600,
      token_type: "bearer",
      user: fixtureUser,
    });
  });
  provider.use((_req, res) => res.status(404).json({ message: "No fixture for this route" }));
  const providerServer = provider.listen(0, "127.0.0.1");
  await once(providerServer, "listening");
  t.after(() => new Promise<void>((resolve) => providerServer.close(() => resolve())));
  const providerAddress = providerServer.address();
  assert(providerAddress && typeof providerAddress !== "string");
  process.env.DB_DIR = dir;
  process.env.DB_PATH = join(dir, "main.db");
  process.env.NODE_ENV = "test";
  process.env.VITE_SUPABASE_URL = `http://127.0.0.1:${providerAddress.port}`;
  process.env.DATABASE_URL = "";
  process.env.SUPABASE_DB_URL = "";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "";
  process.env.FONNTE_TOKEN = "";
  process.env.OTP_WHATSAPP_WEBHOOK_URL = "";
  process.env.OTP_EMAIL_WEBHOOK_URL = "";
  process.env.RESEND_API_KEY = "";
  process.env.ALLOW_OTP_SANDBOX = "true";

  const { default: db, initDb } = await import("../src/db/database.ts");
  initDb();
  const { populateUserSession } = await import("../src/middleware/auth.ts");
  const { apiGatewayAuthMiddleware } = await import("../src/middleware/serverBootstrap.ts");
  const { idempotencyMiddleware } = await import("../src/middleware/idempotency.ts");
  const { mobileRouter } = await import("../src/routes/mobileRoutes.ts");
  const { shopRouter } = await import("../src/routes/shopRoutes.ts");
  const { router: authRouter } = await import("../src/routes/authRoutes.ts");
  const { uploadRouter } = await import("../src/routes/uploadRoutes.ts");
  const { assemblyRouter } = await import("../src/routes/production/assemblyRoutes.ts");
  const { terminalDailyRecordRouter } = await import("../src/routes/production/terminalDailyRecordRoutes.ts");
  const { inventoryRouter } = await import("../src/routes/inventoryRoutes.ts");
  const { purchasingRouter } = await import("../src/routes/purchasingRoutes.ts");

  const app = express();
  app.use(express.json(), cookieParser(), populateUserSession, apiGatewayAuthMiddleware, idempotencyMiddleware);
  app.use(authRouter, uploadRouter, shopRouter, mobileRouter, assemblyRouter, terminalDailyRecordRouter,
    inventoryRouter, purchasingRouter);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    await rm(dir, { recursive: true, force: true });
  });
  const address = server.address();
  assert(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  async function request(path: string, options: {
    method?: string; body?: unknown; cookie?: string; token?: string; key?: string;
  } = {}) {
    const response = await fetch(origin + path, {
      method: options.method || (options.body === undefined ? "GET" : "POST"),
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        ...(options.cookie ? { Cookie: options.cookie } : {}),
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
        ...(options.key ? { "Idempotency-Key": options.key } : {}),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    const setCookie = response.headers.get("set-cookie");
    return { status: response.status, json: await response.json(), setCookie,
      cookie: setCookie?.split(";")[0] };
  }

  await t.test("self registration starts with Staff authority and preserves password spaces", async () => {
    const body = {
      username: "starter-fixture",
      name: "Starter Fixture",
      password: " fixture-password ",
      role: "HR",
      level: "MANAGER",
    };
    const signup = await request("/api/auth/register", { body });
    assert.equal(signup.status, 200);
    assert.deepEqual(db.prepare("SELECT role, level, status FROM users WHERE username = ?").get(body.username),
      { role: "HR", level: "STAFF", status: "PENDING" });
    db.prepare("UPDATE users SET status = 'APPROVED' WHERE username = ?").run(body.username);
    assert.equal((await request("/api/auth/login", { body: { username: body.username, password: body.password } })).status, 200);
    const staffLogin = await request("/api/mobile/auth/login", {
      body: { username: body.username, password: body.password },
    });
    assert.equal(staffLogin.status, 200);
    const currentYear = Number(new Intl.DateTimeFormat("en", {
      year: "numeric", timeZone: "Asia/Jakarta",
    }).format(new Date()));
    const insertLeave = db.prepare(`INSERT INTO hr_leaves
      (id, employee_username, leave_type, start_date, end_date, status, created_at)
      VALUES (?, ?, 'ANNUAL', ?, ?, ?, ?)`);
    insertLeave.run("leave-archived", body.username, `${currentYear-1}-04-01`, `${currentYear-1}-04-03`, "APPROVED", "2000-01-01");
    insertLeave.run("leave-cross-year", body.username, `${currentYear-1}-12-31`, `${currentYear}-01-02`, "APPROVED", "2000-01-02");
    for (let row = 0; row < 15; row++) {
      insertLeave.run(`leave-draft-${row}`, body.username, `${currentYear}-03-01`, `${currentYear}-03-01`, "PENDING", "2000-02-01");
    }
    const ess = await request("/api/mobile/ess-summary", { token: staffLogin.json.token });
    assert.equal(ess.status, 200);
    assert.equal(ess.json.leave.remaining_days, 10);
  });

  await t.test("the OAuth route rejects other providers before issuing a cookie", async () => {
    const count = () => db.prepare(
      "SELECT (SELECT COUNT(*) FROM shop_customers) AS accounts, (SELECT COUNT(*) FROM shop_customer_sessions) AS sessions",
    ).get();
    const before = count();
    const rejected = await request("/api/shop/auth/oauth/exchange", {
      body: { provider: "APPLE", id_token: "fixture", nonce: "fixture" },
    });
    assert.equal(rejected.status, 400);
    assert.equal(rejected.json.code, "UNSUPPORTED_OAUTH_PROVIDER");
    assert.equal(rejected.setCookie, null);
    assert.deepEqual(count(), before);
  });

  await t.test("Google uses the ID token grant through the Supabase SDK and issues the ERP session", async () => {
    const grant = { provider: "GOOGLE", id_token: "google-fixture", nonce: "raw-fixture-nonce" };
    const denied = await request("/api/shop/auth/oauth/exchange", {
      body: { ...grant, nonce: "incorrect" },
    });
    assert.equal(denied.status, 401);
    assert.equal(denied.setCookie, null);
    const result = await request("/api/shop/auth/oauth/exchange", { body: grant });
    assert.equal(result.status, 200);
    assert.match(result.setCookie || "", /HttpOnly/);
    const profile = await request("/api/shop/customer-session", { cookie: result.cookie });
    assert.equal(profile.json.data.id, result.json.data.id);
    assert.equal(profile.json.data.supabase_user_id, "google-fixture-id");
    assert.equal(profile.json.data.phone, null);
    assert.equal(profile.json.data.company, "");
    const fallback = await request("/api/shop/auth/oauth/exchange", {
      body: { provider: "GOOGLE", access_token: "fixture-access" },
    });
    assert.equal(fallback.status, 200);
    assert.equal(fallback.json.data.id, profile.json.data.id);
  });

  await t.test("OTP, canonical session, profile and web checkout maintain account ownership", async () => {
    async function register(channel: "EMAIL" | "WHATSAPP", suffix: string) {
      const profile = {
        channel, customer_name: `Customer ${suffix}`, company: "Fixture Company",
        email: `buyer${suffix}@example.test`, phone: `0812345000${suffix}`, consents: { terms: true },
      };
      const challenge = await request("/api/shop/auth/register/request-otp", { body: profile });
      assert.equal(challenge.status, 200);
      assert.equal(challenge.json.data.delivery_mode, "SANDBOX_PREVIEW");
      const registered = await request("/api/shop/auth/register/verify-otp", { body: {
        challenge_id: challenge.json.data.challenge_id,
        otp_code: challenge.json.data.sandbox_preview_code,
      } });
      assert.equal(registered.status, 200);
      assert.match(registered.setCookie || "", /HttpOnly/);
      assert(registered.cookie);
      return { profile, id: registered.json.data.id, cookie: registered.cookie };
    }
    const buyer = await register("EMAIL", "01");
    const another = await register("WHATSAPP", "02");
    db.prepare("UPDATE shop_customers SET auth_provider = 'APPLE', phone = NULL, phone_normalized = NULL WHERE id = ?")
      .run(buyer.id);

    const login = await request("/api/shop/auth/login/request-otp", {
      body: { channel: "EMAIL", identifier: buyer.profile.email },
    });
    assert.equal(login.status, 200);
    const auth = await request("/api/shop/auth/login/verify-otp", { body: {
      challenge_id: login.json.data.challenge_id, otp_code: login.json.data.sandbox_preview_code,
    } });
    assert.equal(auth.status, 200);
    assert.equal(auth.json.data.id, buyer.id);
    assert(auth.cookie);
    const session = await request("/api/shop/customer-session", { cookie: auth.cookie });
    assert.equal(session.json.data.id, buyer.id);
    assert(session.json.session_expires_at);
    const conflict = await request("/api/shop/customer-profile", {
      method: "PATCH", cookie: auth.cookie, body: { phone: another.profile.phone },
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.json.code, "PHONE_ALREADY_IN_USE");

    db.prepare(`
      INSERT INTO items(id, item_code, name, type, uom, unit_price, shop_promo_price, shop_moq, is_published_shop)
      VALUES ('ALIGN-SKU', 'FG-ALIGN', 'Alignment Fixture', 'FINISHED', 'PCS', 100000, 90000, 2, 1)
    `).run();
    db.prepare(`
      INSERT INTO inventory(item_id, physical_qty, available_qty, free_stock)
      VALUES ('ALIGN-SKU', 10, 10, 10)
    `).run();
    const checkout = (phone: string, qty: number) => request("/api/shop/checkout", {
      cookie: auth.cookie, body: {
        customer_name: buyer.profile.customer_name, customer_phone: phone,
        customer_email: another.profile.email,
        delivery_method: "PICKUP", payment_method: "TRANSFER_MANUAL",
        items: [{ item_id: "ALIGN-SKU", qty }],
      },
    });
    assert.equal((await checkout(another.profile.phone, 1)).status, 400);
    const first = await checkout(another.profile.phone, 2);
    assert.equal(first.status, 200);
    assert.equal(first.json.data.total_amount, 180000);
    const profile = () => request("/api/shop/customer-session", { cookie: auth.cookie });
    assert.equal((await profile()).json.data.phone, null);
    const second = await checkout("081234500099", 2);
    assert.equal(second.status, 200);
    const updated = (await profile()).json.data;
    assert.equal(updated.id, buyer.id);
    assert(updated.phone);
    assert(updated.erp_customer_id);
    const owned = "/api/shop/customer-orders?scope=owned";
    const orders = await request(owned, { cookie: auth.cookie });
    assert.equal(orders.json.scope, "owned");
    assert.equal(orders.json.data.length, 2);
    assert.deepEqual((await request(owned, { cookie: another.cookie })).json.data, []);
    assert.equal((await request("/api/shop/auth/logout", { cookie: auth.cookie, body: {} })).status, 200);
    assert.equal((await profile()).status, 401);
  });

  await t.test("checkout replays one committed order for the same owner and operation", async () => {
    const operation = crypto.randomUUID();
    const context = await request("/api/shop/checkout/context");
    const otherContext = await request("/api/shop/checkout/context");
    assert.equal(context.status, 200);
    assert.ok(context.cookie);
    assert.notEqual(context.json.scope, otherContext.json.scope);
    const body = {
      customer_name: "Guest Receipt",
      customer_phone: "081234567999",
      delivery_method: "PICKUP",
      payment_method: "TRANSFER_MANUAL",
      items: [{ item_id: "ALIGN-SKU", qty: 2 }],
    };
    const order = await request("/api/shop/checkout", { body, key: operation, cookie: context.cookie });
    assert.equal(order.status, 200);
    const replay = await request("/api/shop/checkout", { body, key: operation, cookie: context.cookie });
    assert.equal(replay.status, 200);
    assert.equal(replay.json.data.order_id, order.json.data.order_id);
    const conflict = await request("/api/shop/checkout", {
      body: { ...body, customer_name: "Changed" },
      key: operation,
      cookie: context.cookie,
    });
    assert.equal(conflict.status, 409);
    const receipt = await request("/api/shop/checkout/receipt", { key: operation, cookie: context.cookie });
    assert.equal(receipt.status, 200);
    assert.equal(receipt.json.data.order_id, order.json.data.order_id);
    assert.equal((await request("/api/shop/checkout/receipt", {
      key: operation, cookie: otherContext.cookie,
    })).status, 404);
    assert.equal((await request("/api/shop/checkout/receipt", { key: operation })).status, 401);

    const trackingPath = `/api/shop/orders/${order.json.data.order_number}`;
    const visitor = await request(trackingPath);
    assert.equal(visitor.json.data.tracking_only, true);
    assert.equal(visitor.json.data.customer_phone, undefined);
    assert.equal((await request(trackingPath, { cookie: order.cookie })).json.data.customer_phone, body.customer_phone);
    assert.equal((await request(`${trackingPath}/confirm-payment`, { body: {} })).status, 403);

    const passwordHash = await bcrypt.hash("fixture-password", 4);
    db.prepare("INSERT INTO users (id, username, name, password, role, status) VALUES (?, ?, ?, ?, 'FC', 'APPROVED')")
      .run("align-fc", "align-fc", "Finance Fixture", passwordHash);
    const session = await request("/api/mobile/auth/login", {
      body: { username: "align-fc", password: "fixture-password" },
    });
    const orderId = order.json.data.order_id;
    const statusUrl = `/api/erp/shop-management/orders/${orderId}/status`;
    const confirm = () => request(statusUrl, {
      method: "PUT", token: session.json.token, body: { payment_status: "PAID" },
    });
    const status = () => (db.prepare("SELECT payment_status FROM shop_orders WHERE id = ?")
      .get(orderId) as { payment_status: string }).payment_status;
    const journalCount = () => (db.prepare("SELECT COUNT(*) AS count FROM journal_entries WHERE reference_id = ?")
      .get(orderId) as { count: number }).count;
    db.exec("CREATE TEMP TRIGGER audit_fail_journal BEFORE INSERT ON journal_entries BEGIN SELECT RAISE(ABORT, 'audit injected failure'); END");
    try {
      assert.equal((await confirm()).status, 500);
      assert.equal(status(), "PENDING_PAYMENT");
      assert.equal(journalCount(), 0);
    } finally {
      db.exec("DROP TRIGGER audit_fail_journal");
    }
    assert.equal((await confirm()).status, 200);
    assert.equal((await confirm()).status, 200);
    assert.equal(status(), "PAID");
    assert.equal(journalCount(), 1);
  });

  await t.test("staged payment proofs are private and bound to the uploader", async () => {
    const dataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aT1cAAAAASUVORK5CYII=";
    const upload = await request("/api/shop/payment-proofs", { body: { dataUrl } });
    assert.equal(upload.status, 200);
    const url = upload.json.url;
    assert.equal((await fetch(origin + url)).status, 404);
    const ownProof = await fetch(origin + url, { headers: { Cookie: upload.cookie! } });
    assert.equal(ownProof.status, 200);
    assert.equal(ownProof.headers.get("cache-control"), "private, no-store");
    await ownProof.arrayBuffer();
    const body = {
      customer_name: "Proof Fixture",
      customer_phone: "081234567777",
      delivery_method: "PICKUP",
      payment_method: "TRANSFER_MANUAL",
      payment_proof_url: url,
      items: [{ item_id: "ALIGN-SKU", qty: 2 }],
    };
    assert.equal((await request("/api/shop/checkout", { body })).status, 400);
    const checkout = await request("/api/shop/checkout", { body, cookie: upload.cookie });
    assert.equal(checkout.status, 200);
    assert.equal((db.prepare("SELECT order_id FROM shop_payment_proof_owners WHERE asset_id = ?")
      .get(upload.json.id) as { order_id: string }).order_id, checkout.json.data.order_id);
  });

  await t.test("Daily Record replays once for the assigned operator and keeps role checks on retry", async () => {
    db.prepare("INSERT INTO projects (id, name, due_date) VALUES ('ALIGN-PROJECT', 'Alignment Project', '2026-12-31')").run();
    const password = "fixture-password";
    const hash = await bcrypt.hash(password, 4);
    for (const [id, role] of [["align-operator", "OPERATOR"], ["align-staff", "HR"]]) {
      db.prepare("INSERT INTO users (id, username, name, password, role, status) VALUES (?, ?, ?, ?, ?, 'APPROVED')")
        .run(id, id, id, hash, role);
    }
    db.prepare(`
      INSERT INTO production_manpower (id, nik, name, role_title, specialization, user_username, active_project_id)
      VALUES ('ALIGN-OP', 'ALIGN-EMP', 'Alignment Operator', 'Operator', 'Casting', 'align-operator', 'ALIGN-PROJECT')
    `).run();
    const signIn = (username: string) => request("/api/mobile/auth/login", { body: { username, password } });
    const operator = await signIn("align-operator");
    const staff = await signIn("align-staff");
    assert.equal(operator.json.app_scope, "OPERATOR_MOBILE");
    assert.equal(staff.json.app_scope, "BACKOFFICE_MOBILE");
    const token = operator.json.token;
    assert.equal((await request("/api/mobile/bootstrap", { token })).json.user.id, "align-operator");
    assert.equal((await request("/api/mobile/outbox/capabilities", { token })).json.daily_record_receipts, 1);
    assert.equal((await request("/api/mobile/backoffice/hub", { token })).status, 403);
    assert.equal((await request("/api/mobile/approvals/pending", { token: staff.json.token })).status, 200);
    assert.equal((await request("/api/mobile/backoffice/authorize", {
      token: staff.json.token, body: { doc_type: "PURCHASE_ORDER", doc_id: "fixture", action: "APPROVE" },
    })).status, 403);

    const workstation = await request("/api/mobile/shopfloor/workstation?project_id=ALIGN-PROJECT", { token });
    assert.equal(workstation.status, 200, JSON.stringify(workstation.json.error));
    assert.equal(workstation.json.operator.active_project_id, "ALIGN-PROJECT");
    for (const field of ["active_projects", "work_order_tickets", "bop_steps", "floor_threads", "floor_requests", "active_ndps", "shift_handovers"]) {
      assert.ok(Array.isArray(workstation.json[field]), field);
    }
    const stations = await request("/api/production/stations/list", { token });
    assert.equal(stations.status, 200, JSON.stringify(stations.json.error));
    assert.ok(Array.isArray(stations.json.data));
    const scope = await request("/api/production/terminal/projects/ALIGN-PROJECT/scope-options", { token });
    assert.equal(scope.status, 200, JSON.stringify(scope.json.error));
    assert.equal(scope.json.project.id, "ALIGN-PROJECT");
    for (const key of ["wots", "stations", "processes"]) assert.ok(Array.isArray(scope.json[key]));
    const products = await request("/api/shop/products?featured=true");
    assert.equal(products.status, 200);
    assert.ok(Array.isArray(products.json.data));
    assert.ok(Array.isArray(products.json.categories));

    const handoverPayload = {
      token,
      key: crypto.randomUUID(),
      body: { action_type: "SHIFT_HANDOVER", shift: "SHIFT_1", notes: "Fixture", handover_to: "Next" },
    };
    const handover = await request("/api/mobile/shopfloor/quick-action", handoverPayload);
    assert.equal(handover.status, 200);
    const repeatedHandover = await request("/api/mobile/shopfloor/quick-action", handoverPayload);
    assert.equal(repeatedHandover.status, 200);
    assert.equal(repeatedHandover.json.handover_id, handover.json.handover_id);
    assert.equal((db.prepare("SELECT project_id FROM production_shift_handovers WHERE id = ?")
      .get(handover.json.handover_id) as { project_id: string }).project_id, "ALIGN-PROJECT");

    const body = { project_id: "ALIGN-PROJECT", scope: "PROJECT", record_date: "2026-12-21", activity: "Fixture" };
    const key = "alignment-operation";
    const submit = (session: string, data = body) =>
      request("/api/production/terminal/daily-records", { token: session, body: data, key });
    const created = await submit(token);
    assert.equal(created.status, 201);
    const replay = await submit(token);
    assert.equal(replay.status, 200);
    assert.equal(replay.json.record.id, created.json.record.id);
    assert.equal((await submit(token, { ...body, activity: "Different payload" })).status, 409);
    assert.equal((await submit(staff.json.token)).status, 403);
    const records = await request("/api/production/terminal/projects/ALIGN-PROJECT/daily-records", { token });
    assert.equal(records.json.data.length, 1);
    db.prepare("UPDATE production_manpower SET active_project_id = NULL WHERE id = 'ALIGN-OP'").run();
    assert.equal((await submit(token)).status, 403);
  });

  await t.test("Warehouse issue quota uses ERP net issued quantity and validates stock units", async () => {
    const { listProjectIssueQuotas, confirmProjectMaterialIssue } =
      await import("../src/services/warehouse/materialIssueService.ts");
    db.prepare("UPDATE projects SET qty = 4 WHERE id = 'ALIGN-PROJECT'").run();
    db.prepare(`
      INSERT INTO boms (id, project_id, item_id, required_qty)
      VALUES ('ALIGN-BOM', 'ALIGN-PROJECT', 'ALIGN-SKU', 2)
    `).run();
    db.prepare(`
      INSERT INTO project_floor_balance (project_id, item_id, issued_minor, returned_minor)
      VALUES ('ALIGN-PROJECT', 'ALIGN-SKU', 5000, 1000)
    `).run();
    assert.deepEqual(listProjectIssueQuotas(db, "ALIGN-PROJECT", 4)["ALIGN-SKU"],
      { required: 8, consumed: 4, remaining: 4 });

    const issue = (qty: number, uom: string) => confirmProjectMaterialIssue({
      project_id: "ALIGN-PROJECT", terminal_id: "ALIGN-TERMINAL", actor: "warehouse-fixture",
      lines: [{ item_id: "ALIGN-SKU", qty, uom }],
    }, db);
    assert.throws(() => issue(1, "KG"), { code: "MATERIAL_UOM_MISMATCH" });
    assert.throws(() => issue(1.5, "PCS"), { code: "INVALID_MATERIAL_QTY" });
    assert.throws(() => issue(5, "PCS"), { code: "BOM_QUOTA_EXCEEDED" });
  });

  await t.test("signed document references resolve to their canonical ERP records", async () => {
    const { initWorkspaceTable } = await import("../src/routes/documentRouteHelpers.ts");
    const { signDocumentQrSig, verifyQrSigInput } = await import("../src/utils/qrSignature.ts");
    initWorkspaceTable();
    db.exec(`
      INSERT INTO finish_good_records (id, fgr_number, project_id, item_code)
        VALUES ('FGR-FIXTURE', 'FGR-CODE', 'ALIGN-PROJECT', 'ALIGN-SKU');
      INSERT INTO workspace_documents
        (id, document_code, title, document_type, created_by_username, created_by_name,
         content_json, created_at, updated_at)
        VALUES ('DOC-FIXTURE', 'DOC-CODE', 'Fixture', 'MEMO', 'Eghy', 'Fixture signer',
                '{}', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
      INSERT INTO purchase_requests (id, pr_number, project_id, status)
        VALUES ('PR-FIXTURE', 'PR-CODE', 'ALIGN-PROJECT', 'DRAFTED');
      INSERT INTO general_requests
        (id, request_code, title, category, department, requester_name, requester_username, pr_id)
        VALUES ('GR-FIXTURE', 'GR-CODE', 'Fixture', 'TOOLING', 'WAREHOUSE', 'Fixture signer',
                'Eghy', 'PR-FIXTURE');
      INSERT INTO operational_expenses
        (id, expense_number, period_key, expense_date, category, title, amount, requested_by)
        VALUES ('OPEX-FIXTURE', 'OPX-CODE', '2026-01', '2026-01-01',
                'OPERASIONAL', 'Fixture', 1, 'Eghy');
    `);
    for (const [docType, docId, expectedStatus, expectedQuery] of [
      ["FGR", "FGR-CODE", "APPROVED", "ALIGN-PROJECT"],
      ["WORKSPACE_DOC", "DOC-CODE", "DRAFT", "DOC-CODE"],
      ["GENERAL_REQ", "GR-CODE", "SUBMITTED", "GR-CODE"],
      ["GENERAL_REQ", "PR-CODE", "DRAFTED", "PR-CODE"],
      ["VOUCHER", "OPX-CODE", "PENDING_FINANCE", "OPX-CODE"],
    ]) {
      const signed = signDocumentQrSig({ signerIdentifier: "Eghy", docType, docId });
      assert.ok(signed, docType);
      const verification = verifyQrSigInput(signed.token);
      assert.equal(verification.isValid, true, docType);
      assert.equal(verification.doc.dbFound, true, docType);
      assert.equal(verification.doc.dbStatus, expectedStatus, docType);
      assert.equal(verification.doc.searchQuery, expectedQuery, docType);
    }
  });

  await t.test("workspace versions persist under the ERP data directory", async () => {
    const { readFile, mkdir, rmdir } = await import("node:fs/promises");
    const { dirname } = await import("node:path");
    const { STORAGE_DIR, saveDocxArtifactToDisk, savePdfArtifactToDisk } =
      await import("../src/routes/documentRouteHelpers.ts");
    assert.equal(STORAGE_DIR, join(dir, "workspace-docs"));
    const first = saveDocxArtifactToDisk("fixture", 1, Buffer.from("first"));
    const second = saveDocxArtifactToDisk("fixture", 1, Buffer.from("second"));
    const archived = savePdfArtifactToDisk("fixture", 1, Buffer.from("pdf"));
    assert.notEqual(first, second);
    assert.equal(dirname(archived), STORAGE_DIR);
    assert.equal(await readFile(first, "utf8"), "first");
    assert.equal(await readFile(second, "utf8"), "second");

    await rm(STORAGE_DIR, { recursive: true });
    const { writeFile } = await import("node:fs/promises");
    await writeFile(STORAGE_DIR, "unavailable directory");
    try {
      assert.throws(() => saveDocxArtifactToDisk("fixture", 2, Buffer.from("failed")));
    } finally {
      await rm(STORAGE_DIR);
      await mkdir(STORAGE_DIR);
      await rmdir(STORAGE_DIR);
    }
  });

  await t.test("inventory and pending PRs distinguish selected quote date from latest quote", async () => {
    db.exec(`
      INSERT INTO suppliers (id, name) VALUES ('QUOTE-A', 'Supplier A'), ('QUOTE-B', 'Supplier B');
      INSERT INTO item_supplier_prices (item_id, supplier_id, unit_price, updated_at, is_preferred, lead_time_days)
      VALUES ('ALIGN-SKU', 'QUOTE-A', 100, '2026-12-01', 1, 5),
             ('ALIGN-SKU', 'QUOTE-B', 120, '2026-12-21', 0, 7);
      INSERT INTO purchase_requests (id, pr_number, project_id, status)
        VALUES ('PR-QUOTE', 'QUOTE-FIXTURE', 'ALIGN-PROJECT', 'AUTHORIZED');
      INSERT INTO pr_items (id, pr_id, item_id, qty, preferred_supplier_id)
        VALUES ('PR-QUOTE-LINE', 'PR-QUOTE', 'ALIGN-SKU', 2, 'QUOTE-B');
    `);
    const session = await request("/api/mobile/auth/login", {
      body: { username: "align-fc", password: "fixture-password" },
    });
    assert.equal(session.status, 200);
    const token = session.json.token;
    for (const path of ["/api/inventory", "/api/inventory/full"]) {
      const result = await request(path, { token });
      assert.equal(result.status, 200);
      const item = result.json.find((row: { id: string }) => row.id === "ALIGN-SKU");
      assert.equal(item.ssot_unit_price, 100);
      assert.equal(item.price_as_of, "2026-12-01");
      assert.equal(item.latest_supplier_quote_at, "2026-12-21");
    }
    const pendingQuote = async () => {
      const result = await request("/api/purchasing/pending-prs", { token });
      assert.equal(result.status, 200);
      return result.json.find((row: { pr_item_id: string }) => row.pr_item_id === "PR-QUOTE-LINE");
    };
    const selected = await pendingQuote();
    assert.equal(selected.unit_price, 120);
    assert.equal(selected.price_as_of, "2026-12-21");
    assert.equal(selected.lead_time_days, 7);
    db.prepare("UPDATE item_supplier_prices SET unit_price = 0 WHERE item_id = ? AND supplier_id = ?")
      .run("ALIGN-SKU", "QUOTE-B");
    const fallback = await pendingQuote();
    assert.equal(fallback.unit_price, 100);
    assert.equal(fallback.price_as_of, "2026-12-01");
    assert.equal(fallback.lead_time_days, 5);
    db.prepare("UPDATE item_supplier_prices SET unit_price = 0 WHERE item_id = ?")
      .run("ALIGN-SKU");
    const rfq = await pendingQuote();
    assert.equal(rfq.is_rfq, 1);
    assert.equal(rfq.unit_price, 0);
    assert.equal(rfq.price_as_of, null);
  });
});
