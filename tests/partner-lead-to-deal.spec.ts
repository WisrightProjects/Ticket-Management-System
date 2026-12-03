// API tests for the Lead To Deal partner ticket API (/api/partner/lead-to-deal): auth, tenancy, shapes, thread, status labels.
import { test, expect, type APIRequestContext } from "@playwright/test";

const BASE = process.env.TEST_BACKEND_URL ?? "http://localhost:5001";
const API = `${BASE}/api/partner/lead-to-deal`;
const KEY = process.env.LEAD_TO_DEAL_API_KEY ?? "";

const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const TENANT_A = `tenant-a-${suffix}`;
const TENANT_B = `tenant-b-${suffix}`;

const keyHeaders = (key = KEY) => ({ "x-api-key": key });

function newTicket(tenantId: string, overrides: Record<string, unknown> = {}) {
  return {
    tenantId,
    tenantName:  `Company ${tenantId}`,
    name:        "Asha Rao",
    email:       "asha@example.test",
    subject:     `Leads not importing ${suffix}`,
    description: "The CSV import stops at row 12.",
    ...overrides,
  };
}

async function createTicket(request: APIRequestContext, tenantId: string, overrides: Record<string, unknown> = {}) {
  const res = await request.post(`${API}/tickets`, { data: newTicket(tenantId, overrides), headers: keyHeaders() });
  expect(res.status()).toBe(201);
  return res.json();
}

async function staffSignIn(request: APIRequestContext) {
  const res = await request.post(`${BASE}/api/auth/sign-in/email`, { data: { email: "admin@wisright.com", password: "Test@123" } });
  expect(res.ok()).toBeTruthy();
}

async function staffSetStatus(request: APIRequestContext, ticketId: string, status: string) {
  const res = await request.patch(`${BASE}/api/tickets/${ticketId}/status`, { data: { status } });
  expect(res.status()).toBe(200);
}

test.describe.configure({ mode: "serial" });

test.describe("Lead To Deal partner API — auth", () => {
  test("the test server has a partner key configured", () => {
    expect(KEY.length).toBeGreaterThan(0);
  });

  test("missing key answers 401", async ({ request }) => {
    const res = await request.get(`${API}/tickets?tenantId=${TENANT_A}`);
    expect(res.status()).toBe(401);
    expect(await res.json()).toEqual({ error: "Not authenticated" });
  });

  test("wrong key answers 401 before the body is validated", async ({ request }) => {
    const res = await request.post(`${API}/tickets`, { data: {}, headers: keyHeaders(`${KEY}x`) });
    expect(res.status()).toBe(401);
    expect(await res.json()).toEqual({ error: "Not authenticated" });
  });

  test("no session cookie is needed with a valid key", async ({ request }) => {
    const res = await request.get(`${API}/tickets?tenantId=${TENANT_A}`, { headers: keyHeaders() });
    expect(res.status()).toBe(200);
  });
});

test.describe("Lead To Deal partner API — create", () => {
  test("creates a ticket and answers 201 with a TicketSummary", async ({ request }) => {
    const res = await request.post(`${API}/tickets`, { data: newTicket(TENANT_A, { type: "BUG" }), headers: keyHeaders() });
    expect(res.status()).toBe(201);
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(["createdAt", "priority", "status", "statusLabel", "ticketId", "title", "type", "updatedAt"]);
    expect(body.ticketId).toMatch(/^TKT-\d{4,}$/);
    expect(body).toMatchObject({ title: `Leads not importing ${suffix}`, type: "BUG", priority: "MEDIUM", status: "UN_ASSIGNED", statusLabel: "Open" });
    expect(new Date(body.createdAt).toISOString()).toBe(body.createdAt);
  });

  test("type defaults to SUPPORT", async ({ request }) => {
    expect((await createTicket(request, TENANT_A)).type).toBe("SUPPORT");
  });

  test("staff see the ticket under project Lead To Deal with the sender recorded", async ({ request }) => {
    const created = await createTicket(request, TENANT_A);
    await staffSignIn(request);
    const staffView = await (await request.get(`${BASE}/api/tickets/${created.ticketId}`)).json();
    expect(staffView).toMatchObject({ project: "Lead To Deal", senderName: "Asha Rao", senderEmail: "asha@example.test" });
  });

  test("bad input answers 400 with per-field messages", async ({ request }) => {
    const res = await request.post(`${API}/tickets`, {
      data: newTicket(TENANT_A, { email: "not-an-email", subject: "   ", type: "TASK", tenantName: undefined }),
      headers: keyHeaders(),
    });
    expect(res.status()).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Validation failed");
    expect(Object.keys(body.fields).sort()).toEqual(["email", "subject", "tenantName", "type"]);
    expect(typeof body.fields.email).toBe("string");
  });

  test("an empty body lists every required field", async ({ request }) => {
    const res = await request.post(`${API}/tickets`, { headers: keyHeaders() });
    expect(res.status()).toBe(400);
    const { fields } = await res.json();
    expect(Object.keys(fields).sort()).toEqual(["description", "email", "name", "subject", "tenantId", "tenantName"]);
  });
});

test.describe("Lead To Deal partner API — list and tenancy", () => {
  test("lists only the requested tenant's tickets, newest first, paged", async ({ request }) => {
    const first = await createTicket(request, TENANT_B, { subject: "B first" });
    const second = await createTicket(request, TENANT_B, { subject: "B second" });

    const res = await request.get(`${API}/tickets?tenantId=${TENANT_B}&page=1&pageSize=1`, { headers: keyHeaders() });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ total: 2, page: 1, pageSize: 1, totalPages: 2 });
    expect(body.data.map((t: { ticketId: string }) => t.ticketId)).toEqual([second.ticketId]);

    const all = await (await request.get(`${API}/tickets?tenantId=${TENANT_B}`, { headers: keyHeaders() })).json();
    expect(all.pageSize).toBe(20);
    expect(all.data.map((t: { ticketId: string }) => t.ticketId)).toEqual([second.ticketId, first.ticketId]);

    const tenantA = await (await request.get(`${API}/tickets?tenantId=${TENANT_A}&pageSize=50`, { headers: keyHeaders() })).json();
    const tenantAIds = tenantA.data.map((t: { ticketId: string }) => t.ticketId);
    expect(tenantA.total).toBeGreaterThan(0);
    expect(tenantAIds).not.toContain(first.ticketId);
    expect(tenantAIds).not.toContain(second.ticketId);
  });

  test("list without tenantId or with pageSize over 50 answers 400", async ({ request }) => {
    const missing = await request.get(`${API}/tickets`, { headers: keyHeaders() });
    expect(missing.status()).toBe(400);
    expect((await missing.json()).fields).toHaveProperty("tenantId");
    const tooBig = await request.get(`${API}/tickets?tenantId=${TENANT_A}&pageSize=51`, { headers: keyHeaders() });
    expect(tooBig.status()).toBe(400);
    expect((await tooBig.json()).fields).toHaveProperty("pageSize");
  });

  test("another tenant's ticket answers 404, never 403", async ({ request }) => {
    const ticket = await createTicket(request, TENANT_A);
    const read = await request.get(`${API}/tickets/${ticket.ticketId}?tenantId=${TENANT_B}`, { headers: keyHeaders() });
    expect(read.status()).toBe(404);
    expect(await read.json()).toEqual({ error: "Ticket not found" });

    const reply = await request.post(`${API}/tickets/${ticket.ticketId}/comments?tenantId=${TENANT_B}`, {
      data: { name: "Intruder", email: "x@example.test", body: "hello" }, headers: keyHeaders(),
    });
    expect(reply.status()).toBe(404);
  });

  test("a ticket outside the Lead To Deal project answers 404", async ({ request }) => {
    await staffSignIn(request);
    const internal = await request.post(`${BASE}/api/internal/tickets`, {
      data: { title: `Internal ${suffix}`, description: "Not a partner ticket", type: "SUPPORT", priority: "MEDIUM" },
    });
    expect(internal.status()).toBe(201);
    const { ticketId } = await internal.json();
    const res = await request.get(`${API}/tickets/${ticketId}?tenantId=${TENANT_A}`, { headers: keyHeaders() });
    expect(res.status()).toBe(404);
  });

  test("unknown ticket id answers 404", async ({ request }) => {
    const res = await request.get(`${API}/tickets/TKT-99999999?tenantId=${TENANT_A}`, { headers: keyHeaders() });
    expect(res.status()).toBe(404);
  });
});

test.describe("Lead To Deal partner API — thread and status", () => {
  test("detail returns the visible thread with agents shown as Support Team", async ({ request }) => {
    const ticket = await createTicket(request, TENANT_A);
    await staffSignIn(request);
    expect((await request.post(`${BASE}/api/tickets/${ticket.ticketId}/comments`, { multipart: { content: "We are looking into it." } })).status()).toBe(201);
    expect((await request.post(`${BASE}/api/tickets/${ticket.ticketId}/comments`, { multipart: { content: "Internal: check importer logs", isInternal: "true" } })).status()).toBe(201);

    const res = await request.get(`${API}/tickets/${ticket.ticketId}?tenantId=${TENANT_A}`, { headers: keyHeaders() });
    expect(res.status()).toBe(200);
    const detail = await res.json();
    expect(detail).toMatchObject({ ticketId: ticket.ticketId, description: "The CSV import stops at row 12.", statusLabel: "Open" });
    expect(detail.comments).toHaveLength(1);
    expect(detail.comments[0]).toMatchObject({ author: "Support Team", fromCustomer: false, body: "We are looking into it." });
    expect(Object.keys(detail.comments[0]).sort()).toEqual(["author", "body", "createdAt", "fromCustomer", "id"]);
  });

  test("customer reply answers 201, keeps WAITING_FOR_CLIENT, and maps status labels", async ({ request }) => {
    const ticket = await createTicket(request, TENANT_A);
    const detailUrl = `${API}/tickets/${ticket.ticketId}?tenantId=${TENANT_A}`;
    await staffSignIn(request);
    await staffSetStatus(request, ticket.ticketId, "OPEN_NOT_STARTED");
    expect((await (await request.get(detailUrl, { headers: keyHeaders() })).json()).statusLabel).toBe("Open");
    await staffSetStatus(request, ticket.ticketId, "WAITING_FOR_CLIENT");

    const reply = await request.post(`${API}/tickets/${ticket.ticketId}/comments?tenantId=${TENANT_A}`, {
      data: { name: "Asha Rao", email: "asha@example.test", body: "Here is the CSV you asked for." }, headers: keyHeaders(),
    });
    expect(reply.status()).toBe(201);
    expect(await reply.json()).toMatchObject({ author: "Asha Rao", fromCustomer: true, body: "Here is the CSV you asked for." });

    const waiting = await (await request.get(detailUrl, { headers: keyHeaders() })).json();
    expect(waiting).toMatchObject({ status: "WAITING_FOR_CLIENT", statusLabel: "Waiting for you" });
    expect(waiting.comments.at(-1)).toMatchObject({ author: "Asha Rao", fromCustomer: true });

    await staffSetStatus(request, ticket.ticketId, "OPEN_IN_PROGRESS");
    expect((await (await request.get(detailUrl, { headers: keyHeaders() })).json()).statusLabel).toBe("In progress");
  });

  test("reply with a bad body answers 400 with fields", async ({ request }) => {
    const ticket = await createTicket(request, TENANT_A);
    const res = await request.post(`${API}/tickets/${ticket.ticketId}/comments?tenantId=${TENANT_A}`, {
      data: { name: "", email: "nope", body: "" }, headers: keyHeaders(),
    });
    expect(res.status()).toBe(400);
    expect(Object.keys((await res.json()).fields).sort()).toEqual(["body", "email", "name"]);
  });
});
