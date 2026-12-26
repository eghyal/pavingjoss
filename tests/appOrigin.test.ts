import assert from "node:assert/strict";
import test from "node:test";
import { getAppOrigin } from "../src/config/appOrigin.ts";

const renderEnv = {
  ERP_MANAGED_HOSTING: "true",
  RENDER: "true",
  RENDER_EXTERNAL_URL: "https://pavingjoss.onrender.com",
};

test("uses the managed Render service URL when APP_URL is unset", () => {
  assert.equal(getAppOrigin(renderEnv), "https://pavingjoss.onrender.com");
});

test("uses an explicitly configured origin before the Render URL", () => {
  assert.equal(
    getAppOrigin({ ...renderEnv, APP_URL: "https://erp.example.test" }),
    "https://erp.example.test",
  );
});

test("limits the Render fallback to managed Render hosting", () => {
  assert.equal(getAppOrigin({ ...renderEnv, ERP_MANAGED_HOSTING: "false" }), null);
  assert.equal(getAppOrigin({ ...renderEnv, RENDER: "false" }), null);
});
